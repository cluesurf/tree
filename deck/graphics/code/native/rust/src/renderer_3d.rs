use glam::{Mat4, Vec3};

use crate::assets::{InstanceRaw, Vertex};
use crate::camera::InteractiveCamera;
use crate::ibl::{IblResources, PREFILTER_MIP_COUNT};
use crate::render_graph::{
    CompositeUniform, FrameUniform, RenderGraphTargets, ShadowCascadeUniform, MSAA_SAMPLE_COUNT,
};
use crate::scene::WoodlandScene;

const SKY_WGSL: &str = include_str!(concat!(env!("OUT_DIR"), "/sky.wgsl"));
const SCENE_WGSL: &str = include_str!(concat!(env!("OUT_DIR"), "/scene.wgsl"));
const COMPOSITE_WGSL: &str = include_str!(concat!(env!("OUT_DIR"), "/composite.wgsl"));

pub struct Renderer3d {
    pub material_bgl: wgpu::BindGroupLayout,
    frame_buffer: wgpu::Buffer,
    cascade_buffers: [wgpu::Buffer; 2],
    cascade_bind_groups: [wgpu::BindGroup; 2],
    composite_buffer: wgpu::Buffer,
    frame_bgl: wgpu::BindGroupLayout,
    shadow_frame_bg: wgpu::BindGroup,
    sky_bgl: wgpu::BindGroupLayout,
    composite_bgl: wgpu::BindGroupLayout,
    env_sampler: wgpu::Sampler,
    clamp_sampler: wgpu::Sampler,
    shadow_sampler: wgpu::Sampler,
    shadow_opaque_pipeline: wgpu::RenderPipeline,
    shadow_alpha_pipeline: wgpu::RenderPipeline,
    sky_pipeline: wgpu::RenderPipeline,
    scene_opaque_pipeline: wgpu::RenderPipeline,
    scene_foliage_pipeline: wgpu::RenderPipeline,
    composite_pipeline: wgpu::RenderPipeline,
}

fn build_directional_light_matrix(center: Vec3, sun_dir: Vec3, half_extent: f32) -> Mat4 {
    let dir = sun_dir.normalize();
    let up = if dir.y.abs() > 0.96 { Vec3::X } else { Vec3::Y };
    // Texel-snap cascade origin so shadows NEVER swim when the camera moves!
    let light_view_raw = Mat4::look_at_rh(center + dir * 45.0, center, up);
    let world_units_per_texel = (half_extent * 2.0) / 2048.0;
    let light_space_center = light_view_raw.transform_point3(center);
    let snapped_x = (light_space_center.x / world_units_per_texel).floor() * world_units_per_texel;
    let snapped_y = (light_space_center.y / world_units_per_texel).floor() * world_units_per_texel;
    let delta_x = snapped_x - light_space_center.x;
    let delta_y = snapped_y - light_space_center.y;

    let mut proj = Mat4::orthographic_rh(
        -half_extent,
        half_extent,
        -half_extent,
        half_extent,
        1.0,
        110.0,
    );
    proj.w_axis.x += delta_x * (1.0 / half_extent);
    proj.w_axis.y += delta_y * (1.0 / half_extent);
    proj * light_view_raw
}

impl Renderer3d {
    pub fn new(device: &wgpu::Device, surface_format: wgpu::TextureFormat) -> Self {
        let frame_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("r3d.frame_uniform"),
            size: std::mem::size_of::<FrameUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let composite_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("r3d.composite_uniform"),
            size: std::mem::size_of::<CompositeUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let env_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("r3d.env_sampler"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });

        let clamp_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("r3d.clamp_sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });

        let shadow_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("r3d.shadow_cmp_sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            compare: Some(wgpu::CompareFunction::LessEqual),
            ..Default::default()
        });

        // Group 0 for scene: frame uniform + IBL + shadow map + samplers
        let frame_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("r3d.frame_bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2Array,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 5,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 6,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 7,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison),
                    count: None,
                },
            ],
        });

        // Group 1: Material textures + factors
        let material_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("r3d.material_bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 5,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });

        // Group 2: Shadow cascade matrix
        let cascade_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("r3d.cascade_bgl"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });

        let cascade_buf_0 = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("r3d.cascade_0"),
            size: std::mem::size_of::<ShadowCascadeUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let cascade_buf_1 = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("r3d.cascade_1"),
            size: std::mem::size_of::<ShadowCascadeUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let cascade_bg_0 = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("r3d.cascade_bg_0"),
            layout: &cascade_bgl,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: cascade_buf_0.as_entire_binding(),
            }],
        });
        let cascade_bg_1 = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("r3d.cascade_bg_1"),
            layout: &cascade_bgl,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: cascade_buf_1.as_entire_binding(),
            }],
        });

        let sky_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("r3d.sky_bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });

        let composite_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("r3d.composite_bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });

        let sky_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("term.slang.sky"),
            source: wgpu::ShaderSource::Wgsl(SKY_WGSL.into()),
        });
        let scene_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("term.slang.scene"),
            source: wgpu::ShaderSource::Wgsl(SCENE_WGSL.into()),
        });
        let composite_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("term.slang.composite"),
            source: wgpu::ShaderSource::Wgsl(COMPOSITE_WGSL.into()),
        });

        // Group 0 for shadow passes: only uFrame (never binds tShadowMap while writing to it!)
        let shadow_frame_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("r3d.shadow_frame_bgl"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });
        let shadow_frame_bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("r3d.shadow_frame_bg"),
            layout: &shadow_frame_bgl,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: frame_buffer.as_entire_binding(),
            }],
        });

        let shadow_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("r3d.shadow_layout"),
            bind_group_layouts: &[Some(&shadow_frame_bgl), Some(&material_bgl), Some(&cascade_bgl)],
            immediate_size: 0,
        });

        let shadow_opaque_pipeline =
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("r3d.shadow_opaque"),
                layout: Some(&shadow_layout),
                vertex: wgpu::VertexState {
                    module: &scene_shader,
                    entry_point: Some("vsShadow"),
                    compilation_options: Default::default(),
                    buffers: &[Some(Vertex::layout()), Some(InstanceRaw::layout())],
                },
                fragment: None,
                primitive: wgpu::PrimitiveState {
                    topology: wgpu::PrimitiveTopology::TriangleList,
                    cull_mode: None,
                    ..Default::default()
                },
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: wgpu::TextureFormat::Depth32Float,
                    depth_write_enabled: Some(true),
                    depth_compare: Some(wgpu::CompareFunction::LessEqual),
                    stencil: Default::default(),
                    bias: wgpu::DepthBiasState {
                        constant: 2,
                        slope_scale: 1.8,
                        clamp: 0.0,
                    },
                }),
                multisample: wgpu::MultisampleState::default(),
                multiview_mask: None,
                cache: None,
            });

        let shadow_alpha_pipeline =
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("r3d.shadow_alpha"),
                layout: Some(&shadow_layout),
                vertex: wgpu::VertexState {
                    module: &scene_shader,
                    entry_point: Some("vsShadow"),
                    compilation_options: Default::default(),
                    buffers: &[Some(Vertex::layout()), Some(InstanceRaw::layout())],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &scene_shader,
                    entry_point: Some("fsShadowAlpha"),
                    compilation_options: Default::default(),
                    targets: &[],
                }),
                primitive: wgpu::PrimitiveState {
                    topology: wgpu::PrimitiveTopology::TriangleList,
                    cull_mode: None,
                    ..Default::default()
                },
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: wgpu::TextureFormat::Depth32Float,
                    depth_write_enabled: Some(true),
                    depth_compare: Some(wgpu::CompareFunction::LessEqual),
                    stencil: Default::default(),
                    bias: wgpu::DepthBiasState {
                        constant: 2,
                        slope_scale: 1.8,
                        clamp: 0.0,
                    },
                }),
                multisample: wgpu::MultisampleState::default(),
                multiview_mask: None,
                cache: None,
            });

        let sky_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("r3d.sky_layout"),
            bind_group_layouts: &[Some(&sky_bgl)],
            immediate_size: 0,
        });

        let sky_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("r3d.sky"),
            layout: Some(&sky_layout),
            vertex: wgpu::VertexState {
                module: &sky_shader,
                entry_point: Some("vsSky"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            fragment: Some(wgpu::FragmentState {
                module: &sky_shader,
                entry_point: Some("fsSky"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: wgpu::TextureFormat::Rgba16Float,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                cull_mode: None,
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: wgpu::TextureFormat::Depth32Float,
                depth_write_enabled: Some(false),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: wgpu::MultisampleState {
                count: MSAA_SAMPLE_COUNT,
                mask: !0,
                alpha_to_coverage_enabled: false,
            },
            multiview_mask: None,
            cache: None,
        });

        let scene_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("r3d.scene_layout"),
            bind_group_layouts: &[Some(&frame_bgl), Some(&material_bgl)],
            immediate_size: 0,
        });

        let scene_opaque_pipeline =
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("r3d.scene_opaque"),
                layout: Some(&scene_layout),
                vertex: wgpu::VertexState {
                    module: &scene_shader,
                    entry_point: Some("vsMain"),
                    compilation_options: Default::default(),
                    buffers: &[Some(Vertex::layout()), Some(InstanceRaw::layout())],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &scene_shader,
                    entry_point: Some("fsMain"),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: wgpu::TextureFormat::Rgba16Float,
                        blend: None,
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                primitive: wgpu::PrimitiveState {
                    topology: wgpu::PrimitiveTopology::TriangleList,
                    cull_mode: None,
                    ..Default::default()
                },
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: wgpu::TextureFormat::Depth32Float,
                    depth_write_enabled: Some(true),
                    depth_compare: Some(wgpu::CompareFunction::Less),
                    stencil: Default::default(),
                    bias: Default::default(),
                }),
                multisample: wgpu::MultisampleState {
                    count: MSAA_SAMPLE_COUNT,
                    mask: !0,
                    alpha_to_coverage_enabled: false,
                },
                multiview_mask: None,
                cache: None,
            });

        // 4x MSAA Alpha-to-Coverage foliage pipeline: crisp photographic leaf edges with zero sort bugs!
        let scene_foliage_pipeline =
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("r3d.scene_foliage_a2c"),
                layout: Some(&scene_layout),
                vertex: wgpu::VertexState {
                    module: &scene_shader,
                    entry_point: Some("vsMain"),
                    compilation_options: Default::default(),
                    buffers: &[Some(Vertex::layout()), Some(InstanceRaw::layout())],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &scene_shader,
                    entry_point: Some("fsMain"),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: wgpu::TextureFormat::Rgba16Float,
                        blend: None,
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                primitive: wgpu::PrimitiveState {
                    topology: wgpu::PrimitiveTopology::TriangleList,
                    cull_mode: None,
                    ..Default::default()
                },
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: wgpu::TextureFormat::Depth32Float,
                    depth_write_enabled: Some(true),
                    depth_compare: Some(wgpu::CompareFunction::Less),
                    stencil: Default::default(),
                    bias: Default::default(),
                }),
                multisample: wgpu::MultisampleState {
                    count: MSAA_SAMPLE_COUNT,
                    mask: !0,
                    alpha_to_coverage_enabled: true,
                },
                multiview_mask: None,
                cache: None,
            });

        let composite_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("r3d.composite_layout"),
            bind_group_layouts: &[Some(&composite_bgl)],
            immediate_size: 0,
        });

        let composite_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("r3d.composite"),
            layout: Some(&composite_layout),
            vertex: wgpu::VertexState {
                module: &composite_shader,
                entry_point: Some("vsComposite"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            fragment: Some(wgpu::FragmentState {
                module: &composite_shader,
                entry_point: Some("fsComposite"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: surface_format,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                cull_mode: None,
                ..Default::default()
            },
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview_mask: None,
            cache: None,
        });

        Self {
            material_bgl,
            frame_buffer,
            cascade_buffers: [cascade_buf_0, cascade_buf_1],
            cascade_bind_groups: [cascade_bg_0, cascade_bg_1],
            composite_buffer,
            frame_bgl,
            shadow_frame_bg,
            sky_bgl,
            composite_bgl,
            env_sampler,
            clamp_sampler,
            shadow_sampler,
            shadow_opaque_pipeline,
            shadow_alpha_pipeline,
            sky_pipeline,
            scene_opaque_pipeline,
            scene_foliage_pipeline,
            composite_pipeline,
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn encode_frame(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        targets: &RenderGraphTargets,
        output_view: &wgpu::TextureView,
        ibl: &IblResources,
        scene: &WoodlandScene,
        camera: &InteractiveCamera,
        time_seconds: f32,
        hud_enabled: bool,
    ) {
        let aspect = (targets.width as f32) / (targets.height.max(1) as f32);
        let view_proj = camera.view_projection(aspect);
        let inv_view_proj = view_proj.inverse();

        let focus_near = camera.position + camera.forward() * 5.5;
        let light_vp_0 = build_directional_light_matrix(focus_near, ibl.sun_direction, 11.5);
        let light_vp_1 = build_directional_light_matrix(Vec3::new(0.0, 2.0, -8.0), ibl.sun_direction, 38.0);

        // Crisp high-altitude Cascade alpine afternoon Rayleigh atmospheric haze
        let alpine_fog = Vec3::new(0.54, 0.70, 0.90).lerp(ibl.fog_color, 0.20);
        let frame_uniform = FrameUniform {
            view_projection: view_proj.to_cols_array_2d(),
            inverse_view_projection: inv_view_proj.to_cols_array_2d(),
            light_view_projection_0: light_vp_0.to_cols_array_2d(),
            light_view_projection_1: light_vp_1.to_cols_array_2d(),
            camera_position: [camera.position.x, camera.position.y, camera.position.z, time_seconds],
            sun_direction: [ibl.sun_direction.x, ibl.sun_direction.y, ibl.sun_direction.z, 6.45],
            sun_color: [ibl.sun_color.x, ibl.sun_color.y, ibl.sun_color.z, 0.60],
            fog_color: [alpine_fog.x, alpine_fog.y, alpine_fog.z, 0.00058],
            render_params: [1.08, 13.0, 0.00045, (PREFILTER_MIP_COUNT - 1) as f32],
            viewport_size: [
                targets.width as f32,
                targets.height as f32,
                1.0 / (targets.width.max(1) as f32),
                1.0 / (targets.height.max(1) as f32),
            ],
        };
        queue.write_buffer(&self.frame_buffer, 0, bytemuck::bytes_of(&frame_uniform));

        queue.write_buffer(
            &self.cascade_buffers[0],
            0,
            bytemuck::bytes_of(&ShadowCascadeUniform {
                light_view_projection: light_vp_0.to_cols_array_2d(),
            }),
        );
        queue.write_buffer(
            &self.cascade_buffers[1],
            0,
            bytemuck::bytes_of(&ShadowCascadeUniform {
                light_view_projection: light_vp_1.to_cols_array_2d(),
            }),
        );

        let composite_uniform = CompositeUniform {
            exposure: 1.15,
            hud_enabled: if hud_enabled { 1.0 } else { 0.0 },
            vignette_strength: 0.16,
            padding: 0.0,
        };
        queue.write_buffer(
            &self.composite_buffer,
            0,
            bytemuck::bytes_of(&composite_uniform),
        );

        let frame_bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("r3d.frame_bg"),
            layout: &self.frame_bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: self.frame_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&ibl.irradiance_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(&ibl.prefilter_view),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(&ibl.brdf_lut_view),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(&targets.shadow_array_view),
                },
                wgpu::BindGroupEntry {
                    binding: 5,
                    resource: wgpu::BindingResource::Sampler(&self.env_sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 6,
                    resource: wgpu::BindingResource::Sampler(&self.clamp_sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 7,
                    resource: wgpu::BindingResource::Sampler(&self.shadow_sampler),
                },
            ],
        });

        let sky_bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("r3d.sky_bg"),
            layout: &self.sky_bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: self.frame_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&ibl.sky_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(&self.env_sampler),
                },
            ],
        });

        let composite_bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("r3d.composite_bg"),
            layout: &self.composite_bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: self.composite_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&targets.hdr_resolve_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(&targets.overlay_2d_view),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::Sampler(&self.clamp_sampler),
                },
            ],
        });

        // Pass 1 & 2: Two cascaded shadow map passes
        for cascade_index in 0..2 {
            let mut shadow_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some(if cascade_index == 0 {
                    "rdg.shadow_cascade_0"
                } else {
                    "rdg.shadow_cascade_1"
                }),
                color_attachments: &[],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &targets.shadow_cascade_views[cascade_index],
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.0),
                        store: wgpu::StoreOp::Store,
                    }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });

            shadow_pass.set_bind_group(0, &self.shadow_frame_bg, &[]);
            shadow_pass.set_bind_group(2, &self.cascade_bind_groups[cascade_index], &[]);

            for batch in &scene.batches {
                if cascade_index == 1 && batch.asset_index >= 9 {
                    continue;
                }
                let asset = &scene.assets[batch.asset_index];
                let primitive = &asset.primitives[batch.primitive_index];
                let material = &asset.materials[primitive.material_index];

                if material.is_alpha_masked {
                    shadow_pass.set_pipeline(&self.shadow_alpha_pipeline);
                } else {
                    shadow_pass.set_pipeline(&self.shadow_opaque_pipeline);
                }
                shadow_pass.set_bind_group(1, &material.bind_group, &[]);
                shadow_pass.set_vertex_buffer(0, primitive.vertex_buffer.slice(..));
                shadow_pass.set_vertex_buffer(1, batch.instance_buffer.slice(..));
                shadow_pass.set_index_buffer(primitive.index_buffer.slice(..), wgpu::IndexFormat::Uint32);
                shadow_pass.draw_indexed(0..primitive.index_count, 0, 0..batch.instance_count);
            }
        }

        // Pass 3: Main 4x MSAA HDR OpenPBR Scene + Sky pass
        {
            let mut main_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("rdg.hdr_scene_4x_msaa"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &targets.hdr_msaa_view,
                    depth_slice: None,
                    resolve_target: Some(&targets.hdr_resolve_view),
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: 0.05,
                            g: 0.07,
                            b: 0.09,
                            a: 1.0,
                        }),
                        store: wgpu::StoreOp::Discard,
                    },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &targets.depth_msaa_view,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.0),
                        store: wgpu::StoreOp::Discard,
                    }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });

            main_pass.set_bind_group(0, &frame_bg, &[]);

            // Ground terrain (opaque displaced pine-needle floor)
            main_pass.set_pipeline(&self.scene_opaque_pipeline);
            main_pass.set_bind_group(1, &scene.terrain_material.bind_group, &[]);
            main_pass.set_vertex_buffer(0, scene.terrain_primitive.vertex_buffer.slice(..));
            main_pass.set_vertex_buffer(1, scene.terrain_instance_buffer.slice(..));
            main_pass.set_index_buffer(
                scene.terrain_primitive.index_buffer.slice(..),
                wgpu::IndexFormat::Uint32,
            );
            main_pass.draw_indexed(0..scene.terrain_primitive.index_count, 0, 0..1);

            // Real USGS 3DEP Mount Shasta + Shastina volcano massif (4,312m summit)
            main_pass.set_bind_group(1, &scene.massif_material.bind_group, &[]);
            main_pass.set_vertex_buffer(0, scene.massif_primitive.vertex_buffer.slice(..));
            main_pass.set_vertex_buffer(1, scene.terrain_instance_buffer.slice(..));
            main_pass.set_index_buffer(
                scene.massif_primitive.index_buffer.slice(..),
                wgpu::IndexFormat::Uint32,
            );
            main_pass.draw_indexed(0..scene.massif_primitive.index_count, 0, 0..1);

            // Glistening Mount Shasta snowmelt creek water surface
            main_pass.set_bind_group(1, &scene.creek_material.bind_group, &[]);
            main_pass.set_vertex_buffer(0, scene.creek_primitive.vertex_buffer.slice(..));
            main_pass.set_vertex_buffer(1, scene.terrain_instance_buffer.slice(..));
            main_pass.set_index_buffer(
                scene.creek_primitive.index_buffer.slice(..),
                wgpu::IndexFormat::Uint32,
            );
            main_pass.draw_indexed(0..scene.creek_primitive.index_count, 0, 0..1);

            // Opaque scanned assets first (trunks, branches, stumps, mossy boulders)
            for batch in &scene.batches {
                let asset = &scene.assets[batch.asset_index];
                let primitive = &asset.primitives[batch.primitive_index];
                let material = &asset.materials[primitive.material_index];
                if material.is_alpha_masked {
                    continue;
                }
                main_pass.set_bind_group(1, &material.bind_group, &[]);
                main_pass.set_vertex_buffer(0, primitive.vertex_buffer.slice(..));
                main_pass.set_vertex_buffer(1, batch.instance_buffer.slice(..));
                main_pass.set_index_buffer(primitive.index_buffer.slice(..), wgpu::IndexFormat::Uint32);
                main_pass.draw_indexed(0..primitive.index_count, 0, 0..batch.instance_count);
            }

            // Alpha-to-Coverage foliage (trees, ferns, shrubs)
            main_pass.set_pipeline(&self.scene_foliage_pipeline);
            for batch in &scene.batches {
                let asset = &scene.assets[batch.asset_index];
                let primitive = &asset.primitives[batch.primitive_index];
                let material = &asset.materials[primitive.material_index];
                if !material.is_alpha_masked {
                    continue;
                }
                main_pass.set_bind_group(1, &material.bind_group, &[]);
                main_pass.set_vertex_buffer(0, primitive.vertex_buffer.slice(..));
                main_pass.set_vertex_buffer(1, batch.instance_buffer.slice(..));
                main_pass.set_index_buffer(primitive.index_buffer.slice(..), wgpu::IndexFormat::Uint32);
                main_pass.draw_indexed(0..primitive.index_count, 0, 0..batch.instance_count);
            }

            // HDR Equirectangular Sky Dome (rendered at z = 0.99999 where depth == 1.0)
            main_pass.set_pipeline(&self.sky_pipeline);
            main_pass.set_bind_group(0, &sky_bg, &[]);
            main_pass.draw(0..3, 0..1);
        }

        // Pass 4: Final AgX Filmic Tonemap + Vello 2D Vector HUD Composite
        {
            let mut composite_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("rdg.agx_vello_composite"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: output_view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            composite_pass.set_pipeline(&self.composite_pipeline);
            composite_pass.set_bind_group(0, &composite_bg, &[]);
            composite_pass.draw(0..3, 0..1);
        }
    }
}
