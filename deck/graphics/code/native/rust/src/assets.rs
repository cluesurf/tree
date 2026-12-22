use anyhow::{Context, Result};
use bytemuck::{Pod, Zeroable};
use glam::{Mat4, Vec2, Vec3};
use image::GenericImageView;
use std::collections::HashMap;
use std::path::Path;

use crate::render_graph::MaterialUniform;

#[repr(C)]
#[derive(Copy, Clone, Debug, Pod, Zeroable)]
pub struct Vertex {
    pub position: [f32; 3],
    pub normal: [f32; 3],
    pub tangent: [f32; 4],
    pub uv: [f32; 2],
}

impl Vertex {
    pub fn layout() -> wgpu::VertexBufferLayout<'static> {
        wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<Vertex>() as wgpu::BufferAddress,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &[
                wgpu::VertexAttribute {
                    offset: 0,
                    shader_location: 0,
                    format: wgpu::VertexFormat::Float32x3,
                },
                wgpu::VertexAttribute {
                    offset: 12,
                    shader_location: 1,
                    format: wgpu::VertexFormat::Float32x3,
                },
                wgpu::VertexAttribute {
                    offset: 24,
                    shader_location: 2,
                    format: wgpu::VertexFormat::Float32x4,
                },
                wgpu::VertexAttribute {
                    offset: 40,
                    shader_location: 3,
                    format: wgpu::VertexFormat::Float32x2,
                },
            ],
        }
    }
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Pod, Zeroable)]
pub struct InstanceRaw {
    pub model_col_0: [f32; 4],
    pub model_col_1: [f32; 4],
    pub model_col_2: [f32; 4],
    pub model_col_3: [f32; 4],
    pub instance_tint: [f32; 4],
}

impl InstanceRaw {
    pub fn from_matrix(matrix: Mat4, tint: Vec3) -> Self {
        let cols = matrix.to_cols_array_2d();
        Self {
            model_col_0: cols[0],
            model_col_1: cols[1],
            model_col_2: cols[2],
            model_col_3: cols[3],
            instance_tint: [tint.x, tint.y, tint.z, 1.0],
        }
    }

    pub fn layout() -> wgpu::VertexBufferLayout<'static> {
        wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<InstanceRaw>() as wgpu::BufferAddress,
            step_mode: wgpu::VertexStepMode::Instance,
            attributes: &[
                wgpu::VertexAttribute {
                    offset: 0,
                    shader_location: 4,
                    format: wgpu::VertexFormat::Float32x4,
                },
                wgpu::VertexAttribute {
                    offset: 16,
                    shader_location: 5,
                    format: wgpu::VertexFormat::Float32x4,
                },
                wgpu::VertexAttribute {
                    offset: 32,
                    shader_location: 6,
                    format: wgpu::VertexFormat::Float32x4,
                },
                wgpu::VertexAttribute {
                    offset: 48,
                    shader_location: 7,
                    format: wgpu::VertexFormat::Float32x4,
                },
                wgpu::VertexAttribute {
                    offset: 64,
                    shader_location: 8,
                    format: wgpu::VertexFormat::Float32x4,
                },
            ],
        }
    }
}

#[allow(dead_code)]
pub struct GpuMaterial {
    pub name: String,
    pub bind_group: wgpu::BindGroup,
    pub is_alpha_masked: bool,
    pub double_sided: bool,
    pub _textures: Vec<wgpu::Texture>,
    pub _uniform_buffer: wgpu::Buffer,
}

#[allow(dead_code)]
pub struct GpuMeshPrimitive {
    pub vertex_buffer: wgpu::Buffer,
    pub index_buffer: wgpu::Buffer,
    pub index_count: u32,
    pub material_index: usize,
    pub min_bounds: Vec3,
    pub max_bounds: Vec3,
}

pub struct LoadedGltfAsset {
    pub primitives: Vec<GpuMeshPrimitive>,
    pub materials: Vec<GpuMaterial>,
    pub mesh_primitive_ranges: Vec<(usize, usize)>,
    pub mesh_min_y: Vec<f32>,
}

#[allow(dead_code)]
pub struct DefaultTextures {
    pub white_srgb: wgpu::Texture,
    pub white_srgb_view: wgpu::TextureView,
    pub white_linear: wgpu::Texture,
    pub white_linear_view: wgpu::TextureView,
    pub flat_normal: wgpu::Texture,
    pub flat_normal_view: wgpu::TextureView,
    pub material_sampler: wgpu::Sampler,
}

impl DefaultTextures {
    pub fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        let white_srgb = upload_rgba8_mipmapped(
            device,
            queue,
            "default.white_srgb",
            1,
            1,
            &[255, 255, 255, 255],
            true,
            false,
        );
        let white_srgb_view = white_srgb.create_view(&wgpu::TextureViewDescriptor::default());

        let white_linear = upload_rgba8_mipmapped(
            device,
            queue,
            "default.white_linear",
            1,
            1,
            &[255, 255, 255, 255],
            false,
            false,
        );
        let white_linear_view = white_linear.create_view(&wgpu::TextureViewDescriptor::default());

        let flat_normal = upload_rgba8_mipmapped(
            device,
            queue,
            "default.flat_normal",
            1,
            1,
            &[128, 128, 255, 255],
            false,
            true,
        );
        let flat_normal_view = flat_normal.create_view(&wgpu::TextureViewDescriptor::default());

        let material_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("material.anisotropic_sampler"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            address_mode_w: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            anisotropy_clamp: 16,
            ..Default::default()
        });

        Self {
            white_srgb,
            white_srgb_view,
            white_linear,
            white_linear_view,
            flat_normal,
            flat_normal_view,
            material_sampler,
        }
    }
}

fn srgb_byte_to_linear(v: u8) -> f32 {
    static LUT: std::sync::OnceLock<[f32; 256]> = std::sync::OnceLock::new();
    let table = LUT.get_or_init(|| {
        let mut arr = [0.0f32; 256];
        for i in 0..256 {
            let s = (i as f32) / 255.0;
            arr[i] = if s <= 0.04045 {
                s / 12.92
            } else {
                ((s + 0.055) / 1.055).powf(2.4)
            };
        }
        arr
    });
    table[v as usize]
}

fn linear_to_srgb_byte(v: f32) -> u8 {
    let c = v.clamp(0.0, 1.0);
    let s = if c <= 0.0031308 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    };
    (s * 255.0 + 0.5).clamp(0.0, 255.0) as u8
}

/// Generates a full high-quality mipmap pyramid (properly linear-averaged for sRGB albedo,
/// renormalized for tangent normal maps, and alpha-coverage preserved for foliage).
pub fn upload_rgba8_mipmapped(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    label: &str,
    width: u32,
    height: u32,
    rgba: &[u8],
    is_srgb: bool,
    is_normal: bool,
) -> wgpu::Texture {
    let mip_levels = (width.max(height) as f32).log2().floor() as u32 + 1;
    let format = if is_srgb {
        wgpu::TextureFormat::Rgba8UnormSrgb
    } else {
        wgpu::TextureFormat::Rgba8Unorm
    };

    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: mip_levels,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });

    let mut cur_w = width;
    let mut cur_h = height;
    let mut cur_data = rgba.to_vec();

    for mip in 0..mip_levels {
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &texture,
                mip_level: mip,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &cur_data,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(cur_w * 4),
                rows_per_image: Some(cur_h),
            },
            wgpu::Extent3d {
                width: cur_w,
                height: cur_h,
                depth_or_array_layers: 1,
            },
        );

        if mip + 1 == mip_levels {
            break;
        }

        let next_w = (cur_w / 2).max(1);
        let next_h = (cur_h / 2).max(1);
        let mut next_data = vec![0u8; (next_w as usize) * (next_h as usize) * 4];

        for y in 0..next_h {
            for x in 0..next_w {
                let sx0 = (x * 2).min(cur_w - 1);
                let sx1 = (x * 2 + 1).min(cur_w - 1);
                let sy0 = (y * 2).min(cur_h - 1);
                let sy1 = (y * 2 + 1).min(cur_h - 1);

                let coords = [(sx0, sy0), (sx1, sy0), (sx0, sy1), (sx1, sy1)];
                let dst = ((y as usize) * (next_w as usize) + (x as usize)) * 4;

                if is_normal {
                    let mut n_sum = Vec3::ZERO;
                    for (sx, sy) in coords {
                        let idx = ((sy as usize) * (cur_w as usize) + (sx as usize)) * 4;
                        let nx = (cur_data[idx] as f32) / 127.5 - 1.0;
                        let ny = (cur_data[idx + 1] as f32) / 127.5 - 1.0;
                        let nz = (cur_data[idx + 2] as f32) / 127.5 - 1.0;
                        n_sum += Vec3::new(nx, ny, nz);
                    }
                    let n = n_sum.normalize_or_zero();
                    next_data[dst] = ((n.x * 0.5 + 0.5) * 255.0).clamp(0.0, 255.0) as u8;
                    next_data[dst + 1] = ((n.y * 0.5 + 0.5) * 255.0).clamp(0.0, 255.0) as u8;
                    next_data[dst + 2] = ((n.z * 0.5 + 0.5) * 255.0).clamp(0.0, 255.0) as u8;
                    next_data[dst + 3] = 255;
                } else if is_srgb {
                    let mut r = 0.0f32;
                    let mut g = 0.0f32;
                    let mut b = 0.0f32;
                    let mut a = 0.0f32;
                    let mut weight_sum = 0.0f32;
                    for (sx, sy) in coords {
                        let idx = ((sy as usize) * (cur_w as usize) + (sx as usize)) * 4;
                        let alpha = (cur_data[idx + 3] as f32) / 255.0;
                        let w = alpha.max(0.05);
                        r += srgb_byte_to_linear(cur_data[idx]) * w;
                        g += srgb_byte_to_linear(cur_data[idx + 1]) * w;
                        b += srgb_byte_to_linear(cur_data[idx + 2]) * w;
                        a += alpha;
                        weight_sum += w;
                    }
                    next_data[dst] = linear_to_srgb_byte(r / weight_sum);
                    next_data[dst + 1] = linear_to_srgb_byte(g / weight_sum);
                    next_data[dst + 2] = linear_to_srgb_byte(b / weight_sum);
                    // Preserve foliage density in distant mips (prevent leaves from vanishing at distance)
                    let avg_alpha = a * 0.25;
                    let boosted_alpha = if avg_alpha > 0.15 && avg_alpha < 0.99 {
                        (avg_alpha * 1.12).min(1.0)
                    } else {
                        avg_alpha
                    };
                    next_data[dst + 3] = (boosted_alpha * 255.0 + 0.5).clamp(0.0, 255.0) as u8;
                } else {
                    for c in 0..4 {
                        let mut sum = 0u32;
                        for (sx, sy) in coords {
                            let idx = ((sy as usize) * (cur_w as usize) + (sx as usize)) * 4 + c;
                            sum += cur_data[idx] as u32;
                        }
                        next_data[dst + c] = (sum / 4) as u8;
                    }
                }
            }
        }
        cur_w = next_w;
        cur_h = next_h;
        cur_data = next_data;
    }

    texture
}

pub fn load_image_texture(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    path: &Path,
    is_srgb: bool,
    is_normal: bool,
) -> Result<wgpu::Texture> {
    let img = image::open(path).with_context(|| format!("Loading texture {}", path.display()))?;
    let (width, height) = img.dimensions();
    let rgba = img.to_rgba8();
    Ok(upload_rgba8_mipmapped(
        device,
        queue,
        &path.display().to_string(),
        width,
        height,
        rgba.as_raw(),
        is_srgb,
        is_normal,
    ))
}

fn compute_tangents(vertices: &mut [Vertex], indices: &[u32]) {
    let mut tan1 = vec![Vec3::ZERO; vertices.len()];
    let mut tan2 = vec![Vec3::ZERO; vertices.len()];

    for tri in indices.chunks_exact(3) {
        let i0 = tri[0] as usize;
        let i1 = tri[1] as usize;
        let i2 = tri[2] as usize;
        let p0 = Vec3::from(vertices[i0].position);
        let p1 = Vec3::from(vertices[i1].position);
        let p2 = Vec3::from(vertices[i2].position);
        let uv0 = Vec2::from(vertices[i0].uv);
        let uv1 = Vec2::from(vertices[i1].uv);
        let uv2 = Vec2::from(vertices[i2].uv);

        let e1 = p1 - p0;
        let e2 = p2 - p0;
        let d1 = uv1 - uv0;
        let d2 = uv2 - uv0;

        let denom = d1.x * d2.y - d2.x * d1.y;
        if denom.abs() < 1e-8 {
            continue;
        }
        let inv = 1.0 / denom;
        let sdir = (e1 * d2.y - e2 * d1.y) * inv;
        let tdir = (e2 * d1.x - e1 * d2.x) * inv;

        tan1[i0] += sdir;
        tan1[i1] += sdir;
        tan1[i2] += sdir;
        tan2[i0] += tdir;
        tan2[i1] += tdir;
        tan2[i2] += tdir;
    }

    for i in 0..vertices.len() {
        let n = Vec3::from(vertices[i].normal).normalize_or_zero();
        let t = tan1[i];
        let ortho = (t - n * n.dot(t)).normalize_or_zero();
        if ortho.length_squared() > 1e-6 {
            let sign = if n.cross(t).dot(tan2[i]) < 0.0 {
                -1.0
            } else {
                1.0
            };
            vertices[i].tangent = [ortho.x, ortho.y, ortho.z, sign];
        } else {
            let fallback = if n.y.abs() < 0.99 {
                Vec3::Y.cross(n).normalize()
            } else {
                Vec3::X.cross(n).normalize()
            };
            vertices[i].tangent = [fallback.x, fallback.y, fallback.z, 1.0];
        }
    }
}

fn gltf_image_to_rgba(image_data: &gltf::image::Data) -> Vec<u8> {
    match image_data.format {
        gltf::image::Format::R8G8B8A8 => image_data.pixels.clone(),
        gltf::image::Format::R8G8B8 => {
            let mut out = Vec::with_capacity((image_data.width * image_data.height * 4) as usize);
            for rgb in image_data.pixels.chunks_exact(3) {
                out.extend_from_slice(&[rgb[0], rgb[1], rgb[2], 255]);
            }
            out
        }
        gltf::image::Format::R8 => {
            let mut out = Vec::with_capacity((image_data.width * image_data.height * 4) as usize);
            for &v in &image_data.pixels {
                out.extend_from_slice(&[v, v, v, 255]);
            }
            out
        }
        gltf::image::Format::R8G8 => {
            let mut out = Vec::with_capacity((image_data.width * image_data.height * 4) as usize);
            for rg in image_data.pixels.chunks_exact(2) {
                out.extend_from_slice(&[rg[0], rg[1], 0, 255]);
            }
            out
        }
        _ => {
            vec![255u8; (image_data.width * image_data.height * 4) as usize]
        }
    }
}

pub fn load_gltf_asset(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    material_bgl: &wgpu::BindGroupLayout,
    defaults: &DefaultTextures,
    path: &Path,
    mesh_filter: Option<&[usize]>,
) -> Result<LoadedGltfAsset> {
    let (document, buffers, images) =
        gltf::import(path).with_context(|| format!("Importing glTF {}", path.display()))?;

    let mut materials = Vec::new();

    // Cache uploaded textures by (image_index, is_srgb, is_normal)
    let mut texture_cache: HashMap<(usize, bool, bool), wgpu::Texture> = HashMap::new();

    for material in document.materials() {
        let mat_name = material.name().unwrap_or("unnamed").to_string();
        let lower_name = mat_name.to_lowercase();
        let pbr = material.pbr_metallic_roughness();
        let base_factor = pbr.base_color_factor();
        let metallic = pbr.metallic_factor();
        let roughness = pbr.roughness_factor();

        let is_foliage = lower_name.contains("leaf")
            || lower_name.contains("leaves")
            || lower_name.contains("fern")
            || lower_name.contains("shrub")
            || lower_name.contains("foliage")
            || lower_name.contains("grass")
            || lower_name.contains("twig")
            || lower_name.contains("needle")
            || lower_name.contains("moss");

        let is_alpha_masked = match material.alpha_mode() {
            gltf::material::AlphaMode::Mask => true,
            gltf::material::AlphaMode::Blend => is_foliage,
            gltf::material::AlphaMode::Opaque => false,
        };

        let alpha_cutoff = if is_alpha_masked {
            material.alpha_cutoff().unwrap_or(0.42).clamp(0.25, 0.55)
        } else {
            0.0
        };

        let translucency = if is_foliage { 0.52 } else { 0.0 };
        let wind_amplitude = if is_foliage { 0.018 } else { 0.0 };
        let flags = (if is_alpha_masked { 1.0 } else { 0.0 }) + (if is_foliage { 2.0 } else { 0.0 });

        let normal_scale = material
            .normal_texture()
            .map(|n| n.scale())
            .unwrap_or(1.0);
        let occlusion_strength = material
            .occlusion_texture()
            .map(|o| o.strength())
            .unwrap_or(1.0);
        let uv_scale = pbr
            .base_color_texture()
            .and_then(|t| t.texture_transform())
            .map(|xform| xform.scale()[0])
            .unwrap_or(1.0);
        let emissive = material.emissive_factor();

        let uniform = MaterialUniform {
            base_color_factor: base_factor,
            pbr_factors: [metallic, roughness, normal_scale, occlusion_strength],
            foliage_params: [alpha_cutoff, translucency, wind_amplitude, flags],
            emissive_factor: [emissive[0], emissive[1], emissive[2], uv_scale],
        };

        let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("material.uniform"),
            size: std::mem::size_of::<MaterialUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        queue.write_buffer(&uniform_buffer, 0, bytemuck::bytes_of(&uniform));

        let mut ensure_tex = |info_idx: Option<usize>, is_srgb: bool, is_normal: bool| {
            if let Some(img_idx) = info_idx {
                let key = (img_idx, is_srgb, is_normal);
                texture_cache.entry(key).or_insert_with(|| {
                    let img = &images[img_idx];
                    let rgba = gltf_image_to_rgba(img);
                    upload_rgba8_mipmapped(
                        device,
                        queue,
                        &format!("{mat_name}.tex_{img_idx}"),
                        img.width,
                        img.height,
                        &rgba,
                        is_srgb,
                        is_normal,
                    )
                });
                Some(key)
            } else {
                None
            }
        };

        let base_key = ensure_tex(
            pbr.base_color_texture().map(|t| t.texture().source().index()),
            true,
            false,
        );
        let normal_key = ensure_tex(
            material.normal_texture().map(|t| t.texture().source().index()),
            false,
            true,
        );
        let mr_key = ensure_tex(
            pbr.metallic_roughness_texture()
                .map(|t| t.texture().source().index()),
            false,
            false,
        );
        let ao_key = ensure_tex(
            material
                .occlusion_texture()
                .map(|t| t.texture().source().index()),
            false,
            false,
        );

        let base_view = base_key.map(|k| {
            texture_cache[&k].create_view(&wgpu::TextureViewDescriptor::default())
        });
        let normal_view = normal_key.map(|k| {
            texture_cache[&k].create_view(&wgpu::TextureViewDescriptor::default())
        });
        let mr_view = mr_key.map(|k| {
            texture_cache[&k].create_view(&wgpu::TextureViewDescriptor::default())
        });
        let ao_view = ao_key.map(|k| {
            texture_cache[&k].create_view(&wgpu::TextureViewDescriptor::default())
        });

        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some(&format!("material.bg.{mat_name}")),
            layout: material_bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniform_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(
                        base_view.as_ref().unwrap_or(&defaults.white_srgb_view),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(
                        normal_view.as_ref().unwrap_or(&defaults.flat_normal_view),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(
                        mr_view.as_ref().unwrap_or(&defaults.white_linear_view),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(
                        ao_view.as_ref().unwrap_or(&defaults.white_linear_view),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 5,
                    resource: wgpu::BindingResource::Sampler(&defaults.material_sampler),
                },
            ],
        });

        materials.push(GpuMaterial {
            name: mat_name,
            bind_group,
            is_alpha_masked,
            double_sided: material.double_sided() || is_foliage,
            _textures: Vec::new(),
            _uniform_buffer: uniform_buffer,
        });
    }

    // Move cached textures into the first material so GPU resources live as long as the asset
    if let Some(first_mat) = materials.first_mut() {
        first_mat._textures.extend(texture_cache.into_values());
    }

    if materials.is_empty() {
        let uniform = MaterialUniform {
            base_color_factor: [0.8, 0.8, 0.8, 1.0],
            pbr_factors: [0.0, 0.7, 1.0, 1.0],
            foliage_params: [0.0, 0.0, 0.0, 0.0],
            emissive_factor: [0.0, 0.0, 0.0, 1.0],
        };
        let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("material.default_uniform"),
            size: std::mem::size_of::<MaterialUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        queue.write_buffer(&uniform_buffer, 0, bytemuck::bytes_of(&uniform));
        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("material.default_bg"),
            layout: material_bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniform_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&defaults.white_srgb_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(&defaults.flat_normal_view),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(&defaults.white_linear_view),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(&defaults.white_linear_view),
                },
                wgpu::BindGroupEntry {
                    binding: 5,
                    resource: wgpu::BindingResource::Sampler(&defaults.material_sampler),
                },
            ],
        });
        materials.push(GpuMaterial {
            name: "default".to_string(),
            bind_group,
            is_alpha_masked: false,
            double_sided: false,
            _textures: Vec::new(),
            _uniform_buffer: uniform_buffer,
        });
    }

    let mut primitives = Vec::new();
    let mut mesh_primitive_ranges = Vec::new();
    let mut mesh_min_y = Vec::new();

    for (mesh_index, mesh) in document.meshes().enumerate() {
        if let Some(allowed) = mesh_filter {
            if !allowed.contains(&mesh_index) {
                continue;
            }
        }
        let start_index = primitives.len();
        let mut overall_min_y = f32::INFINITY;

        for primitive in mesh.primitives() {
            let reader = primitive.reader(|buffer| Some(&buffers[buffer.index()]));
            let positions: Vec<[f32; 3]> = match reader.read_positions() {
                Some(iter) => iter.collect(),
                None => continue,
            };
            let normals: Vec<[f32; 3]> = reader
                .read_normals()
                .map(|iter| iter.collect())
                .unwrap_or_else(|| vec![[0.0, 1.0, 0.0]; positions.len()]);
            let tangents: Option<Vec<[f32; 4]>> =
                reader.read_tangents().map(|iter| iter.collect());
            let uvs: Vec<[f32; 2]> = reader
                .read_tex_coords(0)
                .map(|tc| tc.into_f32().collect())
                .unwrap_or_else(|| vec![[0.0, 0.0]; positions.len()]);
            let indices: Vec<u32> = reader
                .read_indices()
                .map(|ind| ind.into_u32().collect())
                .unwrap_or_else(|| (0..positions.len() as u32).collect());

            let mut min_bounds = Vec3::splat(f32::INFINITY);
            let mut max_bounds = Vec3::splat(f32::NEG_INFINITY);
            let mut vertices = Vec::with_capacity(positions.len());

            for i in 0..positions.len() {
                let p = Vec3::from(positions[i]);
                min_bounds = min_bounds.min(p);
                max_bounds = max_bounds.max(p);
                overall_min_y = overall_min_y.min(p.y);
                let tan = tangents
                    .as_ref()
                    .and_then(|t| t.get(i).copied())
                    .unwrap_or([1.0, 0.0, 0.0, 1.0]);
                vertices.push(Vertex {
                    position: positions[i],
                    normal: normals[i],
                    tangent: tan,
                    uv: uvs[i],
                });
            }

            if tangents.is_none() {
                compute_tangents(&mut vertices, &indices);
            }

            let vertex_buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("mesh.vertices"),
                size: (vertices.len() * std::mem::size_of::<Vertex>()) as u64,
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            queue.write_buffer(&vertex_buffer, 0, bytemuck::cast_slice(&vertices));

            let index_buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("mesh.indices"),
                size: (indices.len() * std::mem::size_of::<u32>()) as u64,
                usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            queue.write_buffer(&index_buffer, 0, bytemuck::cast_slice(&indices));

            let material_index = primitive.material().index().unwrap_or(0);
            primitives.push(GpuMeshPrimitive {
                vertex_buffer,
                index_buffer,
                index_count: indices.len() as u32,
                material_index,
                min_bounds,
                max_bounds,
            });
        }

        mesh_primitive_ranges.push((start_index, primitives.len()));
        mesh_min_y.push(if overall_min_y.is_finite() {
            overall_min_y
        } else {
            0.0
        });
    }

    Ok(LoadedGltfAsset {
        primitives,
        materials,
        mesh_primitive_ranges,
        mesh_min_y,
    })
}

/// Centerline X coordinate of the snowmelt mountain creek meandering through the Mount Shasta glade
/// and curving naturally behind the forested right bend past z = -18m so it never ends in bare ground.
pub fn shasta_creek_center_x(z: f32) -> f32 {
    let bend = (-18.0 - z).max(0.0);
    4.5 + 1.85 * (z * 0.07 + 0.35).sin() + 0.72 * (z * 0.15 - 0.5).sin() + bend * bend * 0.018
}

/// Smooth Mount Shasta lower-montane terrain elevation with carved glacial snowmelt creek and gentle forested valley.
pub fn woodland_terrain_height(x: f32, z: f32) -> f32 {
    let gentle_undulation =
        (x * 0.09).sin() * (z * 0.08).cos() * 0.24 + ((x * 0.21 + z * 0.17).sin()) * 0.08;

    // Gentle valley flanks rising softly beneath the conifer treeline (never bare towering mud berms)
    let lateral = (x.abs() - 24.0).max(0.0);
    let valley_flanks = (lateral * lateral * 0.0014).min(4.2);

    // Carve crisp natural snowmelt creek channel
    let creek_x = shasta_creek_center_x(z);
    let dist_to_creek = (x - creek_x).abs();
    let half_width = 1.48f32;
    let t = (dist_to_creek / half_width).clamp(0.0, 1.0);
    let smooth_bank = t * t * (3.0 - 2.0 * t);
    let creek_active = if z > -58.0 && z < 60.0 { 1.0 } else { 0.0 };
    let creek_carve = (1.0 - smooth_bank) * 0.58 * creek_active;

    gentle_undulation + valley_flanks - creek_carve
}

/// Builds a high-resolution real-PBR displaced Mount Shasta pine-needle forest floor (`forest_ground_04`).
pub fn build_woodland_terrain(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    material_bgl: &wgpu::BindGroupLayout,
    defaults: &DefaultTextures,
    pbr_directory: &Path,
) -> Result<(GpuMeshPrimitive, GpuMaterial)> {
    let grid_res = 200u32;
    let half_extent = 135.0f32;
    let uv_repeat = 58.0f32;

    // Real micro-displacement map from NAS `forest_ground_04` or `forest_leaves_04`
    let stem = if pbr_directory.join("forest_ground_04_diff_2k.jpg").exists() {
        "forest_ground_04"
    } else {
        "forest_leaves_04"
    };
    let disp_path = pbr_directory.join(format!("{stem}_disp_2k.png"));
    let disp_img = image::open(&disp_path).ok().map(|i| i.to_luma8());

    let mut vertices = Vec::with_capacity(((grid_res + 1) * (grid_res + 1)) as usize);
    for gz in 0..=grid_res {
        for gx in 0..=grid_res {
            let u = (gx as f32) / (grid_res as f32);
            let v = (gz as f32) / (grid_res as f32);
            let x = (u * 2.0 - 1.0) * half_extent;
            let z = (v * 2.0 - 1.0) * half_extent;

            let mut y = woodland_terrain_height(x, z);
            if let Some(ref disp) = disp_img {
                let du = (u * uv_repeat).fract();
                let dv = (v * uv_repeat).fract();
                let px = ((du * (disp.width() as f32)) as u32).min(disp.width() - 1);
                let py = ((dv * (disp.height() as f32)) as u32).min(disp.height() - 1);
                let sample = (disp.get_pixel(px, py)[0] as f32) / 255.0;
                y += (sample - 0.5) * 0.06;
            }

            let eps = 0.25;
            let hx = woodland_terrain_height(x + eps, z) - woodland_terrain_height(x - eps, z);
            let hz = woodland_terrain_height(x, z + eps) - woodland_terrain_height(x, z - eps);
            let normal = Vec3::new(-hx, 2.0 * eps, -hz).normalize();
            let tangent = Vec3::new(1.0, hx / (2.0 * eps), 0.0).normalize();

            vertices.push(Vertex {
                position: [x, y, z],
                normal: normal.to_array(),
                tangent: [tangent.x, tangent.y, tangent.z, 1.0],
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
        label: Some("terrain.vertices"),
        size: (vertices.len() * std::mem::size_of::<Vertex>()) as u64,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&vertex_buffer, 0, bytemuck::cast_slice(&vertices));

    let index_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("terrain.indices"),
        size: (indices.len() * std::mem::size_of::<u32>()) as u64,
        usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&index_buffer, 0, bytemuck::cast_slice(&indices));

    let diff_path = pbr_directory.join(format!("{stem}_diff_2k.jpg"));
    let nor_path = pbr_directory.join(format!("{stem}_nor_gl_2k.jpg"));
    let rough_path = pbr_directory.join(format!("{stem}_rough_2k.jpg"));
    let ao_path = pbr_directory.join(format!("{stem}_ao_2k.jpg"));

    let mut owned_textures = Vec::new();
    let diff_tex = load_image_texture(device, queue, &diff_path, true, false).ok();
    let nor_tex = load_image_texture(device, queue, &nor_path, false, true).ok();
    let rough_tex = load_image_texture(device, queue, &rough_path, false, false).ok();
    let ao_tex = load_image_texture(device, queue, &ao_path, false, false).ok();

    let diff_view = diff_tex
        .as_ref()
        .map(|t| t.create_view(&wgpu::TextureViewDescriptor::default()));
    let nor_view = nor_tex
        .as_ref()
        .map(|t| t.create_view(&wgpu::TextureViewDescriptor::default()));
    let rough_view = rough_tex
        .as_ref()
        .map(|t| t.create_view(&wgpu::TextureViewDescriptor::default()));
    let ao_view = ao_tex
        .as_ref()
        .map(|t| t.create_view(&wgpu::TextureViewDescriptor::default()));

    if let Some(t) = diff_tex {
        owned_textures.push(t);
    }
    if let Some(t) = nor_tex {
        owned_textures.push(t);
    }
    if let Some(t) = rough_tex {
        owned_textures.push(t);
    }
    if let Some(t) = ao_tex {
        owned_textures.push(t);
    }

    let uniform = MaterialUniform {
        base_color_factor: [0.58, 0.56, 0.50, 1.0],
        pbr_factors: [0.0, 0.94, 1.25, 0.98],
        foliage_params: [0.0, 0.0, 0.0, 0.0],
        emissive_factor: [0.0, 0.0, 0.0, 1.0],
    };
    let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("terrain.material_uniform"),
        size: std::mem::size_of::<MaterialUniform>() as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&uniform_buffer, 0, bytemuck::bytes_of(&uniform));

    let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("terrain.material_bg"),
        layout: material_bgl,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: uniform_buffer.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::TextureView(
                    diff_view.as_ref().unwrap_or(&defaults.white_srgb_view),
                ),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: wgpu::BindingResource::TextureView(
                    nor_view.as_ref().unwrap_or(&defaults.flat_normal_view),
                ),
            },
            wgpu::BindGroupEntry {
                binding: 3,
                resource: wgpu::BindingResource::TextureView(
                    rough_view.as_ref().unwrap_or(&defaults.white_linear_view),
                ),
            },
            wgpu::BindGroupEntry {
                binding: 4,
                resource: wgpu::BindingResource::TextureView(
                    ao_view.as_ref().unwrap_or(&defaults.white_linear_view),
                ),
            },
            wgpu::BindGroupEntry {
                binding: 5,
                resource: wgpu::BindingResource::Sampler(&defaults.material_sampler),
            },
        ],
    });

    let primitive = GpuMeshPrimitive {
        vertex_buffer,
        index_buffer,
        index_count: indices.len() as u32,
        material_index: 0,
        min_bounds: Vec3::new(-half_extent, -2.0, -half_extent),
        max_bounds: Vec3::new(half_extent, 2.0, half_extent),
    };

    let material = GpuMaterial {
        name: "forest_leaves_04_terrain".to_string(),
        bind_group,
        is_alpha_masked: false,
        double_sided: false,
        _textures: owned_textures,
        _uniform_buffer: uniform_buffer,
    };

    Ok((primitive, material))
}

/// Builds a reflective crystal-clear Mount Shasta snowmelt creek water surface ribbon following `shasta_creek_center_x`.
pub fn build_shasta_creek_water(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    material_bgl: &wgpu::BindGroupLayout,
    defaults: &DefaultTextures,
) -> (GpuMeshPrimitive, GpuMaterial) {
    let seg_z = 160u32;
    let seg_x = 8u32;
    let z_min = -54.0f32;
    let z_max = 52.0f32;
    let half_w = 1.24f32;

    let mut vertices = Vec::with_capacity(((seg_z + 1) * (seg_x + 1)) as usize);
    for iz in 0..=seg_z {
        let vz = (iz as f32) / (seg_z as f32);
        let z = z_min + (z_max - z_min) * vz;
        let cx = shasta_creek_center_x(z);
        // Water surface sits cleanly ~0.35m below surrounding bank level so it never floats on dirt
        let bank_y = 0.5
            * (woodland_terrain_height(cx - 2.0, z) + woodland_terrain_height(cx + 2.0, z));
        let water_y = bank_y - 0.35;

        for ix in 0..=seg_x {
            let ux = (ix as f32) / (seg_x as f32);
            let x = cx + (ux * 2.0 - 1.0) * half_w;
            vertices.push(Vertex {
                position: [x, water_y, z],
                normal: [0.0, 1.0, 0.0],
                tangent: [1.0, 0.0, 0.0, 1.0],
                uv: [ux * 1.4, vz * 24.0],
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
        label: Some("creek.water.vertices"),
        size: (vertices.len() * std::mem::size_of::<Vertex>()) as u64,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&vertex_buffer, 0, bytemuck::cast_slice(&vertices));

    let index_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("creek.water.indices"),
        size: (indices.len() * std::mem::size_of::<u32>()) as u64,
        usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&index_buffer, 0, bytemuck::cast_slice(&indices));

    // Seamless 256x256 micro-ripple tangent normal map for crisp mountain stream reflections
    let n_size = 256u32;
    let mut ripple_rgba = vec![0u8; (n_size * n_size * 4) as usize];
    for py in 0..n_size {
        let v = (py as f32) / (n_size as f32) * std::f32::consts::TAU;
        for px in 0..n_size {
            let u = (px as f32) / (n_size as f32) * std::f32::consts::TAU;
            let dx = (u * 3.0 + v * 2.0).cos() * 0.14
                + (u * 7.0 - v * 5.0).cos() * 0.09
                + (u * 13.0 + v * 9.0).sin() * 0.05;
            let dy = (v * 4.0 - u * 2.0).cos() * 0.12
                + (v * 9.0 + u * 6.0).sin() * 0.08
                + (v * 15.0 - u * 11.0).cos() * 0.04;
            let n = Vec3::new(-dx, -dy, 1.0).normalize();
            let dst = ((py * n_size + px) * 4) as usize;
            ripple_rgba[dst] = ((n.x * 0.5 + 0.5) * 255.0) as u8;
            ripple_rgba[dst + 1] = ((n.y * 0.5 + 0.5) * 255.0) as u8;
            ripple_rgba[dst + 2] = ((n.z * 0.5 + 0.5) * 255.0) as u8;
            ripple_rgba[dst + 3] = 255;
        }
    }
    let ripple_tex = upload_rgba8_mipmapped(
        device,
        queue,
        "creek.water.ripple_normal",
        n_size,
        n_size,
        &ripple_rgba,
        false,
        true,
    );
    let ripple_view = ripple_tex.create_view(&wgpu::TextureViewDescriptor::default());

    let uniform = MaterialUniform {
        base_color_factor: [0.014, 0.032, 0.034, 1.0],
        pbr_factors: [0.0, 0.09, 1.2, 1.0],
        foliage_params: [0.0, 0.0, 0.0, 0.0],
        emissive_factor: [0.0, 0.0, 0.0, 1.0],
    };
    let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("creek.water.uniform"),
        size: std::mem::size_of::<MaterialUniform>() as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&uniform_buffer, 0, bytemuck::bytes_of(&uniform));

    let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("creek.water.bg"),
        layout: material_bgl,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: uniform_buffer.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::TextureView(&defaults.white_srgb_view),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: wgpu::BindingResource::TextureView(&ripple_view),
            },
            wgpu::BindGroupEntry {
                binding: 3,
                resource: wgpu::BindingResource::TextureView(&defaults.white_linear_view),
            },
            wgpu::BindGroupEntry {
                binding: 4,
                resource: wgpu::BindingResource::TextureView(&defaults.white_linear_view),
            },
            wgpu::BindGroupEntry {
                binding: 5,
                resource: wgpu::BindingResource::Sampler(&defaults.material_sampler),
            },
        ],
    });

    let primitive = GpuMeshPrimitive {
        vertex_buffer,
        index_buffer,
        index_count: indices.len() as u32,
        material_index: 0,
        min_bounds: Vec3::new(-4.0, -2.0, z_min),
        max_bounds: Vec3::new(12.0, 4.0, z_max),
    };
    let material = GpuMaterial {
        name: "shasta_snowmelt_creek_water".to_string(),
        bind_group,
        is_alpha_masked: false,
        double_sided: false,
        _textures: vec![ripple_tex],
        _uniform_buffer: uniform_buffer,
    };
    (primitive, material)
}
