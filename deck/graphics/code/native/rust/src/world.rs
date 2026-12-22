use anyhow::{Context, Result};
use glam::{Mat4, Quat, Vec3};
use serde::Deserialize;
use std::collections::HashMap;
use std::path::Path;

use crate::assets::{
    load_gltf_asset, upload_rgba8_mipmapped, DefaultTextures, GpuMaterial, GpuMeshPrimitive,
    InstanceRaw, LoadedGltfAsset, Vertex,
};
use crate::camera::{CameraKeyframe, CameraPreset};
use crate::render_graph::MaterialUniform;

#[derive(Clone, Debug, Deserialize)]
pub struct LightingManifest {
    pub hdri_path: String,
    pub sun_intensity: f32,
    pub ibl_intensity: f32,
    pub exposure: f32,
    pub vignette_strength: f32,
    pub fog_color: [f32; 3],
    pub fog_density: f32,
    pub cascade_near_extent: f32,
    pub cascade_far_extent: f32,
    pub shadow_bias: f32,
}

#[derive(Clone, Debug, Deserialize)]
pub struct TerrainManifest {
    pub pbr_directory: String,
    pub half_extent: f32,
    pub grid_resolution: u32,
    pub uv_repeat: f32,
    pub base_tint: [f32; 3],
    pub roughness_scale: f32,
    pub normal_scale: f32,
    pub undulation_primary: f32,
    pub undulation_secondary: f32,
    pub flank_start: f32,
    pub flank_slope: f32,
    pub flank_maximum: f32,
}

#[derive(Clone, Debug, Deserialize)]
pub struct HydrologyManifest {
    pub active: bool,
    pub base_x: f32,
    pub meander_amplitude_primary: f32,
    pub meander_frequency_primary: f32,
    pub meander_phase_primary: f32,
    pub meander_amplitude_secondary: f32,
    pub meander_frequency_secondary: f32,
    pub meander_phase_secondary: f32,
    pub bend_start_z: f32,
    pub bend_curvature: f32,
    pub half_width: f32,
    pub carve_depth: f32,
    pub water_surface_drop: f32,
    pub z_minimum: f32,
    pub z_maximum: f32,
}

#[derive(Clone, Debug, Deserialize)]
pub struct MassifManifest {
    pub enabled: bool,
    pub dem_path: String,
    #[serde(default)]
    pub ortho_path: String,
    #[serde(default)]
    pub normal_path: String,
    #[serde(default)]
    pub dark_rock_directory: String,
    #[serde(default)]
    pub snow_directory: String,
    pub center_x: f32,
    pub center_z: f32,
    pub span_x: f32,
    pub span_z: f32,
    pub peak_relief: f32,
    pub base_y: f32,
}

#[derive(Clone, Debug, Deserialize)]
pub struct CampfireManifest {
    pub enabled: bool,
    pub position: [f32; 3],
    pub radius: f32,
    pub flame_height: f32,
    pub color: [f32; 3],
    pub intensity: f32,
}

impl Default for CampfireManifest {
    fn default() -> Self {
        Self {
            enabled: false,
            position: [0.0, 0.0, 0.0],
            radius: 0.42,
            flame_height: 0.85,
            color: [1.0, 0.44, 0.10],
            intensity: 0.0,
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct SpeciesAssetManifest {
    pub identifier: String,
    pub model_path: String,
    pub mesh_indices: Vec<usize>,
    pub cast_far_shadow: bool,
}

#[derive(Clone, Debug, Deserialize)]
pub struct PlacementManifest {
    pub asset_index: usize,
    pub mesh_index: usize,
    pub x: f32,
    pub z: f32,
    pub sink_offset: f32,
    pub yaw: f32,
    pub tilt_x: f32,
    pub tilt_z: f32,
    pub scale: [f32; 3],
    pub tint: [f32; 3],
}

#[derive(Clone, Debug, Deserialize)]
pub struct PresetManifest {
    pub name: String,
    pub position: [f32; 3],
    pub target: [f32; 3],
    pub field_of_view_degrees: f32,
}

#[derive(Clone, Debug, Deserialize)]
pub struct KeyframeManifest {
    pub time_normalized: f32,
    pub stage_name: String,
    pub position: [f32; 3],
    pub target: [f32; 3],
    pub field_of_view_degrees: f32,
}

#[derive(Clone, Debug, Deserialize)]
pub struct WorldManifest {
    pub name: String,
    pub crowmark_font_path: String,
    pub lighting: LightingManifest,
    pub terrain: TerrainManifest,
    pub hydrology: HydrologyManifest,
    pub massif: MassifManifest,
    #[serde(default)]
    pub campfire: CampfireManifest,
    pub assets: Vec<SpeciesAssetManifest>,
    pub placements: Vec<PlacementManifest>,
    pub presets: Vec<PresetManifest>,
    pub cinema_keyframes: Vec<KeyframeManifest>,
}

impl WorldManifest {
    pub fn load(path: &Path) -> Result<Self> {
        let raw = std::fs::read_to_string(path)
            .with_context(|| format!("Reading pure-Term world manifest {}", path.display()))?;
        let parsed: Self = serde_json::from_str(&raw)
            .with_context(|| format!("Parsing pure-Term world manifest {}", path.display()))?;
        Ok(parsed)
    }

    pub fn creek_center_x(&self, z: f32) -> f32 {
        let h = &self.hydrology;
        let bend = (h.bend_start_z - z).max(0.0);
        h.base_x
            + h.meander_amplitude_primary
                * (z * h.meander_frequency_primary + h.meander_phase_primary).sin()
            + h.meander_amplitude_secondary
                * (z * h.meander_frequency_secondary + h.meander_phase_secondary).sin()
            + bend * bend * h.bend_curvature
    }

    pub fn terrain_height(&self, x: f32, z: f32) -> f32 {
        let tr = &self.terrain;
        let hy = &self.hydrology;
        let gentle_undulation =
            (x * 0.09).sin() * (z * 0.08).cos() * tr.undulation_primary
                + (x * 0.21 + z * 0.17).sin() * tr.undulation_secondary;

        let lateral = (x.abs() - tr.flank_start).max(0.0);
        let valley_flanks = (lateral * lateral * tr.flank_slope).min(tr.flank_maximum);

        let mut creek_carve = 0.0f32;
        if hy.active && z > hy.z_minimum - 4.0 && z < hy.z_maximum + 8.0 {
            let cx = self.creek_center_x(z);
            let dist = (x - cx).abs();
            let t = (dist / hy.half_width.max(0.1)).clamp(0.0, 1.0);
            let smooth_bank = t * t * (3.0 - 2.0 * t);
            creek_carve = (1.0 - smooth_bank) * hy.carve_depth;
        }
        gentle_undulation + valley_flanks - creek_carve
    }

    pub fn creek_wetness(&self, x: f32, z: f32) -> f32 {
        let hy = &self.hydrology;
        if !hy.active || z < hy.z_minimum - 2.0 || z > hy.z_maximum + 2.0 {
            return 0.0;
        }
        let cx = self.creek_center_x(z);
        let dist = (x - cx).abs();
        let inner = hy.half_width * 0.68;
        let outer = hy.half_width * 0.94;
        let t = ((dist - inner) / (outer - inner).max(0.05)).clamp(0.0, 1.0);
        1.0 - t * t * (3.0 - 2.0 * t)
    }

    pub fn camera_presets(&self) -> Vec<CameraPreset> {
        self.presets
            .iter()
            .map(|p| CameraPreset {
                name: p.name.clone(),
                position: Vec3::from(p.position),
                target: Vec3::from(p.target),
                fov_degrees: p.field_of_view_degrees,
            })
            .collect()
    }

    pub fn camera_keyframes(&self) -> Vec<CameraKeyframe> {
        self.cinema_keyframes
            .iter()
            .map(|k| CameraKeyframe {
                time_normalized: k.time_normalized,
                stage_name: k.stage_name.clone(),
                position: Vec3::from(k.position),
                target: Vec3::from(k.target),
                fov_degrees: k.field_of_view_degrees,
            })
            .collect()
    }
}

pub struct DrawBatch {
    pub asset_index: usize,
    pub primitive_index: usize,
    pub instance_buffer: wgpu::Buffer,
    pub instance_count: u32,
}

pub struct WorldScene {
    pub lighting: LightingManifest,
    pub campfire: CampfireManifest,
    pub campfire_world_pos: Vec3,
    pub asset_cast_far_shadow: Vec<bool>,
    pub assets: Vec<LoadedGltfAsset>,
    pub terrain_primitive: GpuMeshPrimitive,
    pub terrain_material: GpuMaterial,
    pub terrain_instance_buffer: wgpu::Buffer,
    pub water_primitive: Option<GpuMeshPrimitive>,
    pub water_material: Option<GpuMaterial>,
    pub massif_primitive: Option<GpuMeshPrimitive>,
    pub massif_material: Option<GpuMaterial>,
    pub campfire_primitive: Option<GpuMeshPrimitive>,
    pub campfire_material: Option<GpuMaterial>,
    pub batches: Vec<DrawBatch>,
}

fn load_texture_from_path(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    path: &Path,
    is_srgb: bool,
    is_normal: bool,
) -> Result<wgpu::Texture> {
    let img = image::open(path)
        .with_context(|| format!("Opening texture {}", path.display()))?
        .to_rgba8();
    Ok(upload_rgba8_mipmapped(
        device,
        queue,
        &path.to_string_lossy(),
        img.width(),
        img.height(),
        &img,
        is_srgb,
        is_normal,
    ))
}

fn build_manifest_terrain(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    material_bgl: &wgpu::BindGroupLayout,
    defaults: &DefaultTextures,
    manifest: &WorldManifest,
) -> Result<(GpuMeshPrimitive, GpuMaterial)> {
    let tr = &manifest.terrain;
    let grid_res = tr.grid_resolution.max(64);
    let half_extent = tr.half_extent;
    let uv_repeat = tr.uv_repeat;
    let pbr_dir = Path::new(&tr.pbr_directory);

    let stem = pbr_dir
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("forest_ground_04");
    let disp_path = pbr_dir.join(format!("{stem}_disp_2k.png"));
    let disp_img = image::open(&disp_path).ok().map(|i| i.to_luma8());

    let mut vertices = Vec::with_capacity(((grid_res + 1) * (grid_res + 1)) as usize);
    for gz in 0..=grid_res {
        for gx in 0..=grid_res {
            let u = (gx as f32) / (grid_res as f32);
            let v = (gz as f32) / (grid_res as f32);
            let x = (u * 2.0 - 1.0) * half_extent;
            let z = (v * 2.0 - 1.0) * half_extent;

            let mut y = manifest.terrain_height(x, z);
            let wetness = manifest.creek_wetness(x, z);
            if let Some(ref disp) = disp_img {
                let du = (u * uv_repeat).fract();
                let dv = (v * uv_repeat).fract();
                let px = ((du * (disp.width() as f32)) as u32).min(disp.width() - 1);
                let py = ((dv * (disp.height() as f32)) as u32).min(disp.height() - 1);
                let sample = (disp.get_pixel(px, py)[0] as f32) / 255.0;
                y += (sample - 0.5) * 0.055 * (1.0 - 0.5 * wetness);
            }

            let eps = 0.22;
            let hx = manifest.terrain_height(x + eps, z) - manifest.terrain_height(x - eps, z);
            let hz = manifest.terrain_height(x, z + eps) - manifest.terrain_height(x, z - eps);
            let normal = Vec3::new(-hx, 2.0 * eps, -hz).normalize();
            let tangent = Vec3::new(1.0, hx / (2.0 * eps), 0.0).normalize();

            // Encode analytical creek wetness in positive tangent.w (>= 1.0 preserves bitangent sign!)
            vertices.push(Vertex {
                position: [x, y, z],
                normal: normal.to_array(),
                tangent: [tangent.x, tangent.y, tangent.z, 1.0 + wetness * 10.0],
                uv: [u * uv_repeat, v * uv_repeat],
            });
        }
    }

    let mut indices = Vec::with_capacity((grid_res * grid_res * 6) as usize);
    let stride = grid_res + 1;
    for gz in 0..grid_res {
        for gx in 0..grid_res {
            let i0 = gz * stride + gx;
            let i1 = i0 + 1;
            let i2 = i0 + stride;
            let i3 = i2 + 1;
            indices.extend_from_slice(&[i0, i2, i1, i1, i2, i3]);
        }
    }

    let vertex_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("world.terrain.vertices"),
        size: (vertices.len() * std::mem::size_of::<Vertex>()) as u64,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&vertex_buffer, 0, bytemuck::cast_slice(&vertices));

    let index_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("world.terrain.indices"),
        size: (indices.len() * std::mem::size_of::<u32>()) as u64,
        usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&index_buffer, 0, bytemuck::cast_slice(&indices));

    let mut owned_textures = Vec::new();
    let diff_tex = load_texture_from_path(device, queue, &pbr_dir.join(format!("{stem}_diff_2k.jpg")), true, false).ok();
    let nor_tex = load_texture_from_path(device, queue, &pbr_dir.join(format!("{stem}_nor_gl_2k.jpg")), false, true).ok();
    let rough_tex = load_texture_from_path(device, queue, &pbr_dir.join(format!("{stem}_rough_2k.jpg")), false, false).ok();
    let ao_tex = load_texture_from_path(device, queue, &pbr_dir.join(format!("{stem}_ao_2k.jpg")), false, false).ok();

    let diff_view = diff_tex.as_ref().map(|t| t.create_view(&wgpu::TextureViewDescriptor::default()));
    let nor_view = nor_tex.as_ref().map(|t| t.create_view(&wgpu::TextureViewDescriptor::default()));
    let rough_view = rough_tex.as_ref().map(|t| t.create_view(&wgpu::TextureViewDescriptor::default()));
    let ao_view = ao_tex.as_ref().map(|t| t.create_view(&wgpu::TextureViewDescriptor::default()));

    if let Some(t) = diff_tex { owned_textures.push(t); }
    if let Some(t) = nor_tex { owned_textures.push(t); }
    if let Some(t) = rough_tex { owned_textures.push(t); }
    if let Some(t) = ao_tex { owned_textures.push(t); }

    // surfaceMode = 30.0 -> pure-Term stochastic forest floor + wet creek shoreline shader
    let uniform = MaterialUniform {
        base_color_factor: [tr.base_tint[0], tr.base_tint[1], tr.base_tint[2], 1.0],
        pbr_factors: [0.0, tr.roughness_scale, tr.normal_scale, 0.98],
        foliage_params: [0.0, 0.0, 0.0, 30.0],
        emissive_factor: [0.0, 0.0, 0.0, 1.0],
    };
    let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("world.terrain.uniform"),
        size: std::mem::size_of::<MaterialUniform>() as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&uniform_buffer, 0, bytemuck::bytes_of(&uniform));

    let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("world.terrain.bg"),
        layout: material_bgl,
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: uniform_buffer.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(diff_view.as_ref().unwrap_or(&defaults.white_srgb_view)) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(nor_view.as_ref().unwrap_or(&defaults.flat_normal_view)) },
            wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(rough_view.as_ref().unwrap_or(&defaults.white_linear_view)) },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(ao_view.as_ref().unwrap_or(&defaults.white_linear_view)) },
            wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::Sampler(&defaults.material_sampler) },
        ],
    });

    let primitive = GpuMeshPrimitive {
        vertex_buffer,
        index_buffer,
        index_count: indices.len() as u32,
        material_index: 0,
        min_bounds: Vec3::new(-half_extent, -4.0, -half_extent),
        max_bounds: Vec3::new(half_extent, 8.0, half_extent),
    };
    let material = GpuMaterial {
        name: "world_terrain".to_string(),
        bind_group,
        is_alpha_masked: false,
        double_sided: false,
        _textures: owned_textures,
        _uniform_buffer: uniform_buffer,
    };
    Ok((primitive, material))
}

fn build_manifest_water(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    material_bgl: &wgpu::BindGroupLayout,
    defaults: &DefaultTextures,
    manifest: &WorldManifest,
) -> (GpuMeshPrimitive, GpuMaterial) {
    let hy = &manifest.hydrology;
    let seg_z = 320u32;
    let seg_x = 16u32;
    let half_w = hy.half_width * 0.96;

    let mut vertices = Vec::with_capacity(((seg_z + 1) * (seg_x + 1)) as usize);
    for iz in 0..=seg_z {
        let vz = (iz as f32) / (seg_z as f32);
        let z = hy.z_minimum + (hy.z_maximum - hy.z_minimum) * vz;
        let cx = manifest.creek_center_x(z);
        let bank_y = 0.5
            * (manifest.terrain_height(cx - hy.half_width * 1.4, z)
                + manifest.terrain_height(cx + hy.half_width * 1.4, z));
        let water_y = bank_y - hy.water_surface_drop;

        for ix in 0..=seg_x {
            let ux = (ix as f32) / (seg_x as f32);
            let x = cx + (ux * 2.0 - 1.0) * half_w;
            vertices.push(Vertex {
                position: [x, water_y, z],
                normal: [0.0, 1.0, 0.0],
                tangent: [1.0, 0.0, 0.0, 1.0],
                // uv.x spans [0..1] across creek width for smooth analytical shore feathering in pure-Term shader
                uv: [ux, vz],
            });
        }
    }

    let mut indices = Vec::with_capacity((seg_z * seg_x * 6) as usize);
    let stride = seg_x + 1;
    for iz in 0..seg_z {
        for ix in 0..seg_x {
            let i0 = iz * stride + ix;
            let i1 = i0 + 1;
            let i2 = i0 + stride;
            let i3 = i2 + 1;
            indices.extend_from_slice(&[i0, i2, i1, i1, i2, i3]);
        }
    }

    let vertex_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("world.water.vertices"),
        size: (vertices.len() * std::mem::size_of::<Vertex>()) as u64,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&vertex_buffer, 0, bytemuck::cast_slice(&vertices));

    let index_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("world.water.indices"),
        size: (indices.len() * std::mem::size_of::<u32>()) as u64,
        usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&index_buffer, 0, bytemuck::cast_slice(&indices));

    // surfaceMode = 10.0 -> pure-Term physical flowing transparent water shader (zero tiled texture!)
    let uniform = MaterialUniform {
        base_color_factor: [1.0, 1.0, 1.0, 1.0],
        pbr_factors: [0.0, 0.05, 1.0, 1.0],
        foliage_params: [0.0, 0.0, 0.0, 10.0],
        emissive_factor: [0.0, 0.0, 0.0, 1.0],
    };
    let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("world.water.uniform"),
        size: std::mem::size_of::<MaterialUniform>() as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&uniform_buffer, 0, bytemuck::bytes_of(&uniform));

    let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("world.water.bg"),
        layout: material_bgl,
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: uniform_buffer.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&defaults.white_srgb_view) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&defaults.flat_normal_view) },
            wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&defaults.white_linear_view) },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&defaults.white_linear_view) },
            wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::Sampler(&defaults.material_sampler) },
        ],
    });

    let primitive = GpuMeshPrimitive {
        vertex_buffer,
        index_buffer,
        index_count: indices.len() as u32,
        material_index: 0,
        min_bounds: Vec3::new(-4.0, -2.0, hy.z_minimum),
        max_bounds: Vec3::new(16.0, 4.0, hy.z_maximum),
    };
    let material = GpuMaterial {
        name: "world_flowing_water".to_string(),
        bind_group,
        is_alpha_masked: false,
        double_sided: true,
        _textures: Vec::new(),
        _uniform_buffer: uniform_buffer,
    };
    (primitive, material)
}

fn load_binary_dem(path: &Path) -> Result<(usize, usize, Vec<f32>)> {
    let bytes = std::fs::read(path)
        .with_context(|| format!("Reading binary DEM heightfield {}", path.display()))?;
    if bytes.len() < 16 {
        anyhow::bail!("Binary DEM too small: {}", path.display());
    }
    let width = u32::from_le_bytes(bytes[0..4].try_into()?) as usize;
    let height = u32::from_le_bytes(bytes[4..8].try_into()?) as usize;
    let expected = 16 + width * height * 4;
    if bytes.len() < expected {
        anyhow::bail!("Binary DEM truncated: {} < {expected}", bytes.len());
    }
    let mut grid = Vec::with_capacity(width * height);
    for i in 0..(width * height) {
        let o = 16 + i * 4;
        grid.push(f32::from_le_bytes(bytes[o..o + 4].try_into()?));
    }
    Ok((width, height, grid))
}

fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    let t = ((x - edge0) / (edge1 - edge0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn build_manifest_massif(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    material_bgl: &wgpu::BindGroupLayout,
    defaults: &DefaultTextures,
    massif: &MassifManifest,
) -> Result<(GpuMeshPrimitive, GpuMaterial)> {
    let (w, h, grid) = load_binary_dem(Path::new(&massif.dem_path))?;

    let height_at = |gx: usize, gz: usize| -> f32 {
        let u = (gx as f32) / ((w - 1) as f32);
        let v = (gz as f32) / ((h - 1) as f32);
        let h_norm = grid[gz * w + gx];
        let dx = (u - 0.5) * 2.0;
        let dz = (v - 0.5) * 2.0;
        let edge = dx.abs().max(dz.abs());
        let skirt = 1.0 - smoothstep(0.84, 1.0, edge);
        massif.base_y + h_norm * massif.peak_relief * skirt
    };

    let cell_x = massif.span_x / ((w - 1) as f32);
    let cell_z = massif.span_z / ((h - 1) as f32);

    let mut vertices = Vec::with_capacity(w * h);
    for gz in 0..h {
        for gx in 0..w {
            let u = (gx as f32) / ((w - 1) as f32);
            let v = (gz as f32) / ((h - 1) as f32);
            let x = massif.center_x + (u - 0.5) * massif.span_x;
            let z = massif.center_z + (v - 0.5) * massif.span_z;
            let y = height_at(gx, gz);

            let xm = gx.saturating_sub(1);
            let xp = (gx + 1).min(w - 1);
            let zm = gz.saturating_sub(1);
            let zp = (gz + 1).min(h - 1);

            let dhdx = (height_at(xp, gz) - height_at(xm, gz)) / (((xp - xm).max(1) as f32) * cell_x);
            let dhdz = (height_at(gx, zp) - height_at(gx, zm)) / (((zp - zm).max(1) as f32) * cell_z);
            let normal = Vec3::new(-dhdx, 1.0, -dhdz).normalize();
            let tangent = Vec3::new(1.0, dhdx, 0.0).normalize();

            // tangentSign = -1.0 aligns bitangent B with +Z (southward GeoTIFF v-axis)
            vertices.push(Vertex {
                position: [x, y, z],
                normal: normal.to_array(),
                tangent: [tangent.x, tangent.y, tangent.z, -1.0],
                uv: [u, v],
            });
        }
    }

    let mut indices = Vec::with_capacity((w - 1) * (h - 1) * 6);
    for gz in 0..(h - 1) {
        for gx in 0..(w - 1) {
            let i0 = (gz * w + gx) as u32;
            let i1 = i0 + 1;
            let i2 = i0 + (w as u32);
            let i3 = i2 + 1;
            indices.extend_from_slice(&[i0, i2, i1, i1, i2, i3]);
        }
    }

    let vertex_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("world.massif.vertices"),
        size: (vertices.len() * std::mem::size_of::<Vertex>()) as u64,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&vertex_buffer, 0, bytemuck::cast_slice(&vertices));

    let index_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("world.massif.indices"),
        size: (indices.len() * std::mem::size_of::<u32>()) as u64,
        usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&index_buffer, 0, bytemuck::cast_slice(&indices));

    let mut owned_textures = Vec::new();
    let ortho_tex = if !massif.ortho_path.is_empty() {
        Some(load_texture_from_path(device, queue, Path::new(&massif.ortho_path), true, false)?)
    } else {
        None
    };
    let normal_tex = if !massif.normal_path.is_empty() {
        Some(load_texture_from_path(device, queue, Path::new(&massif.normal_path), false, true)?)
    } else {
        None
    };

    let ortho_view = ortho_tex.as_ref().map(|t| t.create_view(&wgpu::TextureViewDescriptor::default()));
    let normal_view = normal_tex.as_ref().map(|t| t.create_view(&wgpu::TextureViewDescriptor::default()));
    if let Some(t) = ortho_tex { owned_textures.push(t); }
    if let Some(t) = normal_tex { owned_textures.push(t); }

    let clamp_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
        label: Some("world.massif.sampler"),
        address_mode_u: wgpu::AddressMode::ClampToEdge,
        address_mode_v: wgpu::AddressMode::ClampToEdge,
        mag_filter: wgpu::FilterMode::Linear,
        min_filter: wgpu::FilterMode::Linear,
        mipmap_filter: wgpu::MipmapFilterMode::Linear,
        anisotropy_clamp: 16,
        ..Default::default()
    });

    // surfaceMode = 20.0 -> pure-Term USGS/NAIP alpine massif micro-relief & glacier roughness shader
    let uniform = MaterialUniform {
        base_color_factor: [1.0, 1.0, 1.0, 1.0],
        pbr_factors: [0.0, 0.90, 0.95, 1.0],
        foliage_params: [0.0, 0.0, 0.0, 20.0],
        emissive_factor: [0.0, 0.0, 0.0, 1.0],
    };
    let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("world.massif.uniform"),
        size: std::mem::size_of::<MaterialUniform>() as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&uniform_buffer, 0, bytemuck::bytes_of(&uniform));

    let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("world.massif.bg"),
        layout: material_bgl,
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: uniform_buffer.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(ortho_view.as_ref().unwrap_or(&defaults.white_srgb_view)) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(normal_view.as_ref().unwrap_or(&defaults.flat_normal_view)) },
            wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&defaults.white_linear_view) },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&defaults.white_linear_view) },
            wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::Sampler(&clamp_sampler) },
        ],
    });

    let primitive = GpuMeshPrimitive {
        vertex_buffer,
        index_buffer,
        index_count: indices.len() as u32,
        material_index: 0,
        min_bounds: Vec3::new(massif.center_x - massif.span_x * 0.5, massif.base_y, massif.center_z - massif.span_z * 0.5),
        max_bounds: Vec3::new(massif.center_x + massif.span_x * 0.5, massif.base_y + massif.peak_relief, massif.center_z + massif.span_z * 0.5),
    };
    let material = GpuMaterial {
        name: "world_dem_ortho_massif".to_string(),
        bind_group,
        is_alpha_masked: false,
        double_sided: false,
        _textures: owned_textures,
        _uniform_buffer: uniform_buffer,
    };
    Ok((primitive, material))
}

fn build_manifest_campfire(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    material_bgl: &wgpu::BindGroupLayout,
    defaults: &DefaultTextures,
    manifest: &WorldManifest,
) -> (Vec3, GpuMeshPrimitive, GpuMaterial) {
    let cf = &manifest.campfire;
    let cx = cf.position[0];
    let cz = cf.position[2];
    let base_y = manifest.terrain_height(cx, cz) + cf.position[1];
    let world_center = Vec3::new(cx, base_y, cz);

    let mut vertices: Vec<Vertex> = Vec::new();
    let mut indices: Vec<u32> = Vec::new();

    // 1. Glowing incandescent ember & coal bed mound (tangent.w = -1.0 signals coal bed to pure-Term shader)
    let segs = 24u32;
    let coal_r = cf.radius * 0.94;
    let center_idx = vertices.len() as u32;
    vertices.push(Vertex {
        position: [cx, base_y + 0.08, cz],
        normal: [0.0, 1.0, 0.0],
        tangent: [1.0, 0.0, 0.0, -1.0],
        uv: [0.5, 0.5],
    });
    for i in 0..=segs {
        let a = (i as f32) * std::f32::consts::TAU / (segs as f32);
        let vx = cx + a.cos() * coal_r;
        let vz = cz + a.sin() * coal_r;
        let vy = manifest.terrain_height(vx, vz) + 0.025;
        vertices.push(Vertex {
            position: [vx, vy, vz],
            normal: [0.0, 1.0, 0.0],
            tangent: [1.0, 0.0, 0.0, -1.0],
            uv: [0.5 + 0.5 * a.cos(), 0.5 + 0.5 * a.sin()],
        });
    }
    for i in 0..segs {
        indices.extend_from_slice(&[center_idx, center_idx + 1 + i, center_idx + 2 + i]);
    }

    // 2. Closed 3D volumetric raymarch bounding box (front faces culled=Back; shader raymarches true 3D combustion + smoke!)
    let box_r = cf.radius * 1.48;
    let box_h = cf.flame_height * 2.20;
    let x0 = cx - box_r;
    let x1 = cx + box_r;
    let y0 = base_y - 0.02;
    let y1 = base_y + box_h;
    let z0 = cz - box_r;
    let z1 = cz + box_r;

    let mut push_quad = |p0: [f32; 3], p1: [f32; 3], p2: [f32; 3], p3: [f32; 3], n: [f32; 3]| {
        let b = vertices.len() as u32;
        vertices.push(Vertex { position: p0, normal: n, tangent: [1.0, 0.0, 0.0, 1.0], uv: [0.0, 0.0] });
        vertices.push(Vertex { position: p1, normal: n, tangent: [1.0, 0.0, 0.0, 1.0], uv: [1.0, 0.0] });
        vertices.push(Vertex { position: p2, normal: n, tangent: [1.0, 0.0, 0.0, 1.0], uv: [1.0, 1.0] });
        vertices.push(Vertex { position: p3, normal: n, tangent: [1.0, 0.0, 0.0, 1.0], uv: [0.0, 1.0] });
        indices.extend_from_slice(&[b, b + 1, b + 2, b, b + 2, b + 3]);
    };

    // Outward CCW faces of the 3D volumetric combustion + smoke bounding box
    push_quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0.0, 0.0, 1.0]);   // +Z front
    push_quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0.0, 0.0, -1.0]);  // -Z back
    push_quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1.0, 0.0, 0.0]);   // +X right
    push_quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1.0, 0.0, 0.0]);  // -X left
    push_quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0.0, 1.0, 0.0]);   // +Y top
    push_quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0.0, -1.0, 0.0]);  // -Y bottom

    let vertex_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("world.campfire.vertices"),
        size: (vertices.len() * std::mem::size_of::<Vertex>()) as u64,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&vertex_buffer, 0, bytemuck::cast_slice(&vertices));

    let index_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("world.campfire.indices"),
        size: (indices.len() * std::mem::size_of::<u32>()) as u64,
        usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&index_buffer, 0, bytemuck::cast_slice(&indices));

    // surfaceMode = 40.0 -> pure-Term 3D volumetric raymarched blackbody combustion, smoke & sparks
    // emissiveFactor.xyz packs [boxHalfRadius, boxHeight, flameHeight] for exact slab intersection!
    let uniform = MaterialUniform {
        base_color_factor: [cf.color[0], cf.color[1], cf.color[2], 1.0],
        pbr_factors: [0.0, 1.0, 1.0, 1.0],
        foliage_params: [0.0, 0.0, 0.0, 40.0],
        emissive_factor: [box_r, box_h, cf.flame_height, 1.0],
    };
    let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("world.campfire.uniform"),
        size: std::mem::size_of::<MaterialUniform>() as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&uniform_buffer, 0, bytemuck::bytes_of(&uniform));

    let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("world.campfire.bg"),
        layout: material_bgl,
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: uniform_buffer.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&defaults.white_srgb_view) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&defaults.flat_normal_view) },
            wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&defaults.white_linear_view) },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&defaults.white_linear_view) },
            wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::Sampler(&defaults.material_sampler) },
        ],
    });

    let primitive = GpuMeshPrimitive {
        vertex_buffer,
        index_buffer,
        index_count: indices.len() as u32,
        material_index: 0,
        min_bounds: Vec3::new(x0, y0, z0),
        max_bounds: Vec3::new(x1, y1, z1),
    };
    let material = GpuMaterial {
        name: "world_campfire_flames".to_string(),
        bind_group,
        is_alpha_masked: false,
        double_sided: true,
        _textures: Vec::new(),
        _uniform_buffer: uniform_buffer,
    };
    (world_center, primitive, material)
}

impl WorldScene {
    pub fn from_manifest(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        material_bgl: &wgpu::BindGroupLayout,
        defaults: &DefaultTextures,
        manifest: &WorldManifest,
    ) -> Result<Self> {
        let mut assets = Vec::with_capacity(manifest.assets.len());
        let mut asset_cast_far_shadow = Vec::with_capacity(manifest.assets.len());
        for spec in &manifest.assets {
            let filter = if spec.mesh_indices.is_empty() {
                None
            } else {
                Some(spec.mesh_indices.as_slice())
            };
            assets.push(load_gltf_asset(
                device,
                queue,
                material_bgl,
                defaults,
                Path::new(&spec.model_path),
                filter,
            )?);
            asset_cast_far_shadow.push(spec.cast_far_shadow);
        }

        let (terrain_primitive, terrain_material) =
            build_manifest_terrain(device, queue, material_bgl, defaults, manifest)?;

        let (water_primitive, water_material) = if manifest.hydrology.active {
            let (p, m) = build_manifest_water(device, queue, material_bgl, defaults, manifest);
            (Some(p), Some(m))
        } else {
            (None, None)
        };

        let (massif_primitive, massif_material) = if manifest.massif.enabled {
            let (p, m) =
                build_manifest_massif(device, queue, material_bgl, defaults, &manifest.massif)?;
            (Some(p), Some(m))
        } else {
            (None, None)
        };

        let (campfire_world_pos, campfire_primitive, campfire_material) = if manifest.campfire.enabled {
            let (pos, p, m) =
                build_manifest_campfire(device, queue, material_bgl, defaults, manifest);
            (pos, Some(p), Some(m))
        } else {
            (Vec3::ZERO, None, None)
        };

        let terrain_instance = [InstanceRaw::from_matrix(Mat4::IDENTITY, Vec3::ONE)];
        let terrain_instance_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("world.terrain.instance"),
            size: std::mem::size_of::<InstanceRaw>() as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        queue.write_buffer(&terrain_instance_buffer, 0, bytemuck::cast_slice(&terrain_instance));

        // Group placements by (asset_index, mesh_index) into GPU instanced draw batches
        let mut grouped: HashMap<(usize, usize), Vec<InstanceRaw>> = HashMap::new();
        for p in &manifest.placements {
            if p.asset_index >= assets.len() {
                continue;
            }
            let asset = &assets[p.asset_index];
            if asset.mesh_min_y.is_empty() {
                continue;
            }
            let mesh_idx = p.mesh_index % asset.mesh_min_y.len();
            let min_y = asset.mesh_min_y[mesh_idx];
            let scale = Vec3::from(p.scale);
            let ground_y = manifest.terrain_height(p.x, p.z);
            let y = ground_y - min_y * scale.y - p.sink_offset;
            let rotation = Quat::from_rotation_y(p.yaw)
                * Quat::from_rotation_x(p.tilt_x)
                * Quat::from_rotation_z(p.tilt_z);
            let model = Mat4::from_scale_rotation_translation(scale, rotation, Vec3::new(p.x, y, p.z));
            grouped
                .entry((p.asset_index, mesh_idx))
                .or_default()
                .push(InstanceRaw::from_matrix(model, Vec3::from(p.tint)));
        }

        let mut keys: Vec<(usize, usize)> = grouped.keys().copied().collect();
        keys.sort_unstable();

        let mut batches = Vec::new();
        for (asset_index, mesh_index) in keys {
            let instances = &grouped[&(asset_index, mesh_index)];
            if instances.is_empty() {
                continue;
            }
            let asset = &assets[asset_index];
            let (start, end) = asset.mesh_primitive_ranges[mesh_index];
            let instance_buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("world.instances"),
                size: (instances.len() * std::mem::size_of::<InstanceRaw>()) as u64,
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            queue.write_buffer(&instance_buffer, 0, bytemuck::cast_slice(instances));

            for primitive_index in start..end {
                batches.push(DrawBatch {
                    asset_index,
                    primitive_index,
                    instance_buffer: instance_buffer.clone(),
                    instance_count: instances.len() as u32,
                });
            }
        }

        Ok(Self {
            lighting: manifest.lighting.clone(),
            campfire: manifest.campfire.clone(),
            campfire_world_pos,
            asset_cast_far_shadow,
            assets,
            terrain_primitive,
            terrain_material,
            terrain_instance_buffer,
            water_primitive,
            water_material,
            massif_primitive,
            massif_material,
            campfire_primitive,
            campfire_material,
            batches,
        })
    }
}
