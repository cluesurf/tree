use anyhow::{Context, Result};
use bytemuck::{Pod, Zeroable};
use glam::Vec3;
use image::codecs::hdr::HdrDecoder;
use std::fs::File;
use std::io::BufReader;
use std::path::Path;

const IBL_BAKE_WGSL: &str = include_str!(concat!(env!("OUT_DIR"), "/ibl_bake.wgsl"));

pub const PREFILTER_MIP_COUNT: u32 = 6;

#[repr(C)]
#[derive(Copy, Clone, Pod, Zeroable)]
struct IblBakeParams {
    width: u32,
    height: u32,
    roughness: f32,
    sample_count: u32,
}

#[allow(dead_code)]
pub struct IblResources {
    pub sky_texture: wgpu::Texture,
    pub sky_view: wgpu::TextureView,
    pub irradiance_texture: wgpu::Texture,
    pub irradiance_view: wgpu::TextureView,
    pub prefilter_texture: wgpu::Texture,
    pub prefilter_view: wgpu::TextureView,
    pub brdf_lut_texture: wgpu::Texture,
    pub brdf_lut_view: wgpu::TextureView,
    pub sun_direction: Vec3,
    pub sun_color: Vec3,
    pub fog_color: Vec3,
}

fn f32_to_f16_bits(value: f32) -> u16 {
    let bits = value.to_bits();
    let sign = ((bits >> 16) & 0x8000) as u16;
    let exp = ((bits >> 23) & 0xff) as i32 - 127 + 15;
    let frac = bits & 0x007fffff;

    if exp <= 0 {
        if exp < -10 {
            return sign;
        }
        let mantissa = (frac | 0x00800000) >> (1 - exp);
        sign | ((mantissa + 0x1000) >> 13) as u16
    } else if exp >= 31 {
        sign | 0x7bff
    } else {
        sign | ((exp as u16) << 10) | ((frac + 0x1000) >> 13) as u16
    }
}

fn load_hdr_equirect(path: &Path) -> Result<(u32, u32, Vec<u16>, Vec3, Vec3, Vec3)> {
    let file =
        File::open(path).with_context(|| format!("Opening HDRI file {}", path.display()))?;
    let decoder = HdrDecoder::new(BufReader::new(file))
        .with_context(|| format!("Decoding Radiance HDR {}", path.display()))?;
    let metadata = decoder.metadata();
    let width = metadata.width;
    let height = metadata.height;

    let mut rgb_bytes = vec![0u8; (width as usize) * (height as usize) * 12];
    use image::ImageDecoder;
    decoder
        .read_image(&mut rgb_bytes)
        .context("Reading float32 HDR pixels")?;

    let floats: &[f32] = bytemuck::cast_slice(&rgb_bytes);
    let mut half_rgba = Vec::with_capacity((width as usize) * (height as usize) * 4);

    // Find brightest upper-hemisphere sun patch and horizon fog color directly from the real sky
    let mut peak_luma = 0.0f32;
    let mut peak_dir = Vec3::new(0.45, 0.72, 0.52).normalize();
    let mut peak_color = Vec3::new(1.0, 0.94, 0.84);
    let mut horizon_sum = Vec3::ZERO;
    let mut horizon_count = 0.0f32;

    for y in 0..height {
        let v = (y as f32 + 0.5) / (height as f32);
        let theta = v * std::f32::consts::PI;
        let sin_theta = theta.sin();
        let cos_theta = theta.cos();

        for x in 0..width {
            let idx = ((y as usize) * (width as usize) + (x as usize)) * 3;
            let r = floats[idx].clamp(0.0, 65000.0);
            let g = floats[idx + 1].clamp(0.0, 65000.0);
            let b = floats[idx + 2].clamp(0.0, 65000.0);

            half_rgba.push(f32_to_f16_bits(r));
            half_rgba.push(f32_to_f16_bits(g));
            half_rgba.push(f32_to_f16_bits(b));
            half_rgba.push(f32_to_f16_bits(1.0));

            if cos_theta > 0.22 {
                let luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
                if luma > peak_luma {
                    peak_luma = luma;
                    let u = (x as f32 + 0.5) / (width as f32);
                    let phi = (u - 0.5) * std::f32::consts::TAU;
                    peak_dir = Vec3::new(sin_theta * phi.cos(), cos_theta, sin_theta * phi.sin())
                        .normalize();
                    let max_c = r.max(g).max(b).max(1e-4);
                    peak_color = Vec3::new(r / max_c, g / max_c, b / max_c)
                        .lerp(Vec3::new(1.0, 0.95, 0.86), 0.35);
                }
            }

            if (0.42..=0.52).contains(&v) {
                horizon_sum += Vec3::new(r.min(4.0), g.min(4.0), b.min(4.0));
                horizon_count += 1.0;
            }
        }
    }

    let fog_color = if horizon_count > 1.0 {
        (horizon_sum / horizon_count) * 0.55
    } else {
        Vec3::new(0.28, 0.34, 0.35)
    };

    Ok((width, height, half_rgba, peak_dir, peak_color, fog_color))
}

pub fn build_ibl_from_hdri(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    hdri_path: &Path,
) -> Result<IblResources> {
    let (width, height, half_rgba, sun_direction, sun_color, fog_color) =
        load_hdr_equirect(hdri_path)?;

    let sky_texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("ibl.sky_hdri"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });

    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &sky_texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        bytemuck::cast_slice(&half_rgba),
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(width * 8),
            rows_per_image: Some(height),
        },
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
    let sky_view = sky_texture.create_view(&wgpu::TextureViewDescriptor::default());

    let irradiance_texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("ibl.irradiance"),
        size: wgpu::Extent3d {
            width: 128,
            height: 64,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    });
    let irradiance_view = irradiance_texture.create_view(&wgpu::TextureViewDescriptor::default());

    let prefilter_texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("ibl.prefilter"),
        size: wgpu::Extent3d {
            width: 512,
            height: 256,
            depth_or_array_layers: 1,
        },
        mip_level_count: PREFILTER_MIP_COUNT,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    });
    let prefilter_view = prefilter_texture.create_view(&wgpu::TextureViewDescriptor::default());

    let brdf_lut_texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("ibl.brdf_lut"),
        size: wgpu::Extent3d {
            width: 256,
            height: 256,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    });
    let brdf_lut_view = brdf_lut_texture.create_view(&wgpu::TextureViewDescriptor::default());

    let linear_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
        label: Some("ibl.bake_sampler"),
        address_mode_u: wgpu::AddressMode::Repeat,
        address_mode_v: wgpu::AddressMode::ClampToEdge,
        mag_filter: wgpu::FilterMode::Linear,
        min_filter: wgpu::FilterMode::Linear,
        ..Default::default()
    });

    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("slang.ibl_bake"),
        source: wgpu::ShaderSource::Wgsl(IBL_BAKE_WGSL.into()),
    });

    let bind_group_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("ibl.bake_bgl"),
        entries: &[
            wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::COMPUTE,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                binding: 1,
                visibility: wgpu::ShaderStages::COMPUTE,
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                binding: 2,
                visibility: wgpu::ShaderStages::COMPUTE,
                ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                binding: 3,
                visibility: wgpu::ShaderStages::COMPUTE,
                ty: wgpu::BindingType::StorageTexture {
                    access: wgpu::StorageTextureAccess::WriteOnly,
                    format: wgpu::TextureFormat::Rgba16Float,
                    view_dimension: wgpu::TextureViewDimension::D2,
                },
                count: None,
            },
        ],
    });

    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("ibl.bake_layout"),
        bind_group_layouts: &[Some(&bind_group_layout)],
        immediate_size: 0,
    });

    let make_pipeline = |entry_point: &str| {
        device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(entry_point),
            layout: Some(&pipeline_layout),
            module: &shader,
            entry_point: Some(entry_point),
            compilation_options: Default::default(),
            cache: None,
        })
    };

    let brdf_pipeline = make_pipeline("csBrdfLut");
    let irradiance_pipeline = make_pipeline("csIrradiance");
    let prefilter_pipeline = make_pipeline("csPrefilter");

    let run_bake = |pipeline: &wgpu::ComputePipeline,
                    output_view: &wgpu::TextureView,
                    params: IblBakeParams| {
        let param_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("ibl.params"),
            size: std::mem::size_of::<IblBakeParams>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        queue.write_buffer(&param_buffer, 0, bytemuck::bytes_of(&params));

        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("ibl.bake_bg"),
            layout: &bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: param_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&sky_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(&linear_sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(output_view),
                },
            ],
        });

        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("ibl.bake_encoder"),
        });
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("ibl.bake_pass"),
                timestamp_writes: None,
            });
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, &bind_group, &[]);
            pass.dispatch_workgroups(params.width.div_ceil(8), params.height.div_ceil(8), 1);
        }
        queue.submit(Some(encoder.finish()));
    };

    run_bake(
        &brdf_pipeline,
        &brdf_lut_view,
        IblBakeParams {
            width: 256,
            height: 256,
            roughness: 0.0,
            sample_count: 128,
        },
    );

    run_bake(
        &irradiance_pipeline,
        &irradiance_view,
        IblBakeParams {
            width: 128,
            height: 64,
            roughness: 1.0,
            sample_count: 256,
        },
    );

    for mip in 0..PREFILTER_MIP_COUNT {
        let mip_width = (512 >> mip).max(1);
        let mip_height = (256 >> mip).max(1);
        let roughness = (mip as f32) / ((PREFILTER_MIP_COUNT - 1) as f32);
        let mip_view = prefilter_texture.create_view(&wgpu::TextureViewDescriptor {
            label: Some("ibl.prefilter_mip"),
            base_mip_level: mip,
            mip_level_count: Some(1),
            ..Default::default()
        });
        run_bake(
            &prefilter_pipeline,
            &mip_view,
            IblBakeParams {
                width: mip_width,
                height: mip_height,
                roughness,
                sample_count: 128,
            },
        );
    }

    Ok(IblResources {
        sky_texture,
        sky_view,
        irradiance_texture,
        irradiance_view,
        prefilter_texture,
        prefilter_view,
        brdf_lut_texture,
        brdf_lut_view,
        sun_direction,
        sun_color,
        fog_color,
    })
}
