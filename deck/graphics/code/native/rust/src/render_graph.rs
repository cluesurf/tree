use bytemuck::{Pod, Zeroable};

pub const MSAA_SAMPLE_COUNT: u32 = 4;
pub const SHADOW_MAP_SIZE: u32 = 2048;
pub const SHADOW_CASCADE_COUNT: u32 = 2;

#[repr(C)]
#[derive(Copy, Clone, Debug, Pod, Zeroable)]
pub struct FrameUniform {
    pub view_projection: [[f32; 4]; 4],
    pub inverse_view_projection: [[f32; 4]; 4],
    pub light_view_projection_0: [[f32; 4]; 4],
    pub light_view_projection_1: [[f32; 4]; 4],
    pub camera_position: [f32; 4],
    pub sun_direction: [f32; 4],
    pub sun_color: [f32; 4],
    pub fog_color: [f32; 4],
    pub render_params: [f32; 4],
    pub viewport_size: [f32; 4],
    pub campfire_position: [f32; 4],
    pub campfire_color: [f32; 4],
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Pod, Zeroable)]
pub struct MaterialUniform {
    pub base_color_factor: [f32; 4],
    pub pbr_factors: [f32; 4],
    pub foliage_params: [f32; 4],
    pub emissive_factor: [f32; 4],
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Pod, Zeroable)]
pub struct ShadowCascadeUniform {
    pub light_view_projection: [[f32; 4]; 4],
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Pod, Zeroable)]
pub struct CompositeUniform {
    pub exposure: f32,
    pub hud_enabled: f32,
    pub vignette_strength: f32,
    pub padding: f32,
}

/// Explicit Render Dependency Graph targets for unified 3D HDR + 2D Vello composition.
#[allow(dead_code)]
pub struct RenderGraphTargets {
    pub width: u32,
    pub height: u32,
    pub hdr_msaa_texture: wgpu::Texture,
    pub hdr_msaa_view: wgpu::TextureView,
    pub hdr_resolve_texture: wgpu::Texture,
    pub hdr_resolve_view: wgpu::TextureView,
    pub depth_msaa_texture: wgpu::Texture,
    pub depth_msaa_view: wgpu::TextureView,
    pub shadow_texture: wgpu::Texture,
    pub shadow_array_view: wgpu::TextureView,
    pub shadow_cascade_views: [wgpu::TextureView; 2],
    pub overlay_2d_texture: wgpu::Texture,
    pub overlay_2d_view: wgpu::TextureView,
}

impl RenderGraphTargets {
    pub fn new(device: &wgpu::Device, width: u32, height: u32) -> Self {
        let width = width.max(1);
        let height = height.max(1);

        let hdr_msaa_texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("rdg.hdr_msaa_color"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: MSAA_SAMPLE_COUNT,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba16Float,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let hdr_msaa_view = hdr_msaa_texture.create_view(&wgpu::TextureViewDescriptor::default());

        let hdr_resolve_texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("rdg.hdr_resolved_color"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba16Float,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let hdr_resolve_view =
            hdr_resolve_texture.create_view(&wgpu::TextureViewDescriptor::default());

        let depth_msaa_texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("rdg.depth_msaa"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: MSAA_SAMPLE_COUNT,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Depth32Float,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let depth_msaa_view =
            depth_msaa_texture.create_view(&wgpu::TextureViewDescriptor::default());

        let shadow_texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("rdg.shadow_cascades"),
            size: wgpu::Extent3d {
                width: SHADOW_MAP_SIZE,
                height: SHADOW_MAP_SIZE,
                depth_or_array_layers: SHADOW_CASCADE_COUNT,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Depth32Float,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let shadow_array_view = shadow_texture.create_view(&wgpu::TextureViewDescriptor {
            label: Some("rdg.shadow_array_view"),
            dimension: Some(wgpu::TextureViewDimension::D2Array),
            ..Default::default()
        });
        let shadow_cascade_0 = shadow_texture.create_view(&wgpu::TextureViewDescriptor {
            label: Some("rdg.shadow_cascade_0"),
            dimension: Some(wgpu::TextureViewDimension::D2),
            base_array_layer: 0,
            array_layer_count: Some(1),
            ..Default::default()
        });
        let shadow_cascade_1 = shadow_texture.create_view(&wgpu::TextureViewDescriptor {
            label: Some("rdg.shadow_cascade_1"),
            dimension: Some(wgpu::TextureViewDimension::D2),
            base_array_layer: 1,
            array_layer_count: Some(1),
            ..Default::default()
        });

        let overlay_2d_texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("rdg.vello_2d_overlay"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let overlay_2d_view =
            overlay_2d_texture.create_view(&wgpu::TextureViewDescriptor::default());

        Self {
            width,
            height,
            hdr_msaa_texture,
            hdr_msaa_view,
            hdr_resolve_texture,
            hdr_resolve_view,
            depth_msaa_texture,
            depth_msaa_view,
            shadow_texture,
            shadow_array_view,
            shadow_cascade_views: [shadow_cascade_0, shadow_cascade_1],
            overlay_2d_texture,
            overlay_2d_view,
        }
    }
}

/// Rolling frame-time governor (tracks frame rate cleanly for telemetry and budget awareness).
pub struct FrameBudgetGovernor {
    smoothed_frame_ms: f32,
    frame_count: u64,
}

impl FrameBudgetGovernor {
    pub fn new() -> Self {
        Self {
            smoothed_frame_ms: 16.6,
            frame_count: 0,
        }
    }

    pub fn record_frame_seconds(&mut self, delta_seconds: f32) {
        let frame_ms = (delta_seconds * 1000.0).clamp(0.5, 250.0);
        if self.frame_count == 0 {
            self.smoothed_frame_ms = frame_ms;
        } else {
            self.smoothed_frame_ms = self.smoothed_frame_ms * 0.90 + frame_ms * 0.10;
        }
        self.frame_count += 1;
    }

    pub fn smoothed_frame_ms(&self) -> f32 {
        self.smoothed_frame_ms
    }

    pub fn smoothed_fps(&self) -> f32 {
        1000.0 / self.smoothed_frame_ms.max(0.1)
    }
}
