use anyhow::{Context, Result};
use glam::Vec3;
use std::path::Path;

use crate::assets::{upload_rgba8_mipmapped, DefaultTextures, GpuMaterial, GpuMeshPrimitive, Vertex};
use crate::render_graph::MaterialUniform;

fn decode_base64(input: &str) -> Result<Vec<u8>> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf = 0u32;
    let mut bits = 0u32;

    for byte in input.bytes() {
        let val = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\n' | b'\r' | b' ' | b'\t' => continue,
            other => anyhow::bail!("Invalid base64 byte {other}"),
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

fn load_shasta_dem_grid(shasta_dem_term_path: &Path) -> Result<(usize, Vec<f32>)> {
    let source = std::fs::read_to_string(shasta_dem_term_path)
        .with_context(|| format!("Reading USGS Mount Shasta DEM {}", shasta_dem_term_path.display()))?;

    let mut b64 = None;
    for line in source.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("back '") {
            if let Some(payload) = rest.strip_suffix('\'') {
                if payload.len() > 1000 {
                    b64 = Some(payload);
                    break;
                }
            }
        }
    }

    let payload = b64.context("Locate base64 USGS DEM payload in shasta-dem.term")?;
    let bytes = decode_base64(payload)?;
    let size = 128usize;
    if bytes.len() < size * size * 2 {
        anyhow::bail!(
            "Mount Shasta DEM byte length {} smaller than expected {}",
            bytes.len(),
            size * size * 2
        );
    }

    let mut grid = Vec::with_capacity(size * size);
    for i in 0..(size * size) {
        let raw = u16::from_le_bytes([bytes[i * 2], bytes[i * 2 + 1]]);
        grid.push((raw as f32) / 65535.0);
    }
    Ok((size, grid))
}

fn sample_dem_bilinear(grid: &[f32], size: usize, u: f32, v: f32) -> f32 {
    let fx = (u.clamp(0.0, 1.0) * ((size - 1) as f32)).clamp(0.0, (size - 1) as f32);
    let fz = (v.clamp(0.0, 1.0) * ((size - 1) as f32)).clamp(0.0, (size - 1) as f32);
    let x0 = fx.floor() as usize;
    let z0 = fz.floor() as usize;
    let x1 = (x0 + 1).min(size - 1);
    let z1 = (z0 + 1).min(size - 1);
    let tx = fx - (x0 as f32);
    let tz = fz - (z0 as f32);

    let h00 = grid[z0 * size + x0];
    let h10 = grid[z0 * size + x1];
    let h01 = grid[z1 * size + x0];
    let h11 = grid[z1 * size + x1];
    let h0 = h00 + (h10 - h00) * tx;
    let h1 = h01 + (h11 - h01) * tx;
    h0 + (h1 - h0) * tz
}

fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    let t = ((x - edge0) / (edge1 - edge0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn hash2(x: f32, y: f32) -> f32 {
    ((x * 127.1 + y * 311.7).sin() * 43758.5453).fract().abs()
}

fn value_noise(x: f32, y: f32) -> f32 {
    let ix = x.floor();
    let iy = y.floor();
    let fx = x - ix;
    let fy = y - iy;
    let ux = fx * fx * (3.0 - 2.0 * fx);
    let uy = fy * fy * (3.0 - 2.0 * fy);
    let a = hash2(ix, iy);
    let b = hash2(ix + 1.0, iy);
    let c = hash2(ix, iy + 1.0);
    let d = hash2(ix + 1.0, iy + 1.0);
    (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy
}

fn fbm(x: f32, y: f32) -> f32 {
    value_noise(x, y) * 0.52
        + value_noise(x * 2.13 + 7.1, y * 2.13 - 3.7) * 0.28
        + value_noise(x * 4.71 - 2.4, y * 4.71 + 9.2) * 0.14
        + value_noise(x * 9.83 + 1.9, y * 9.83 + 4.3) * 0.06
}

/// Builds the real USGS 3DEP Mount Shasta (4,312.1 m) + Shastina (3,738.0 m) stratovolcano massif
/// at authentic Cascade proportions with bright alpine glacier snowfields, dark hornblende andesite crags,
/// and textured subalpine conifer timberline skirt.
pub fn build_shasta_massif(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    material_bgl: &wgpu::BindGroupLayout,
    defaults: &DefaultTextures,
    shasta_dem_term_path: &Path,
    dark_rock_directory: &Path,
    snow_directory: &Path,
) -> Result<(GpuMeshPrimitive, GpuMaterial)> {
    let (size, grid) = load_shasta_dem_grid(shasta_dem_term_path)?;

    // Real broad Cascade stratovolcano silhouette (~21 deg slopes, Shastina left, main 4,312m summit right)
    let center_x = 24.0f32;
    let center_z = -740.0f32;
    let span_x = 1420.0f32;
    let span_z = 1420.0f32;
    let peak_relief = 278.0f32;
    let base_y = -8.0f32;

    let mut vertices = Vec::with_capacity(size * size);
    let height_at = |gx: usize, gz: usize| -> f32 {
        let u = (gx as f32) / ((size - 1) as f32);
        let v = (gz as f32) / ((size - 1) as f32);
        let h_norm = grid[gz * size + gx];
        let dx = (u - 0.5) * 2.0;
        let dz = (v - 0.5) * 2.0;
        let radial = (dx * dx + dz * dz).sqrt();
        let skirt = 1.0 - smoothstep(0.78, 1.0, radial);
        // Subtle natural alpine micro-ridge relief
        let ridge_detail = (fbm(u * 26.0, v * 26.0) - 0.5) * 7.5 * smoothstep(0.15, 0.5, h_norm);
        base_y + (h_norm * peak_relief + ridge_detail) * skirt
    };

    let cell_x = span_x / ((size - 1) as f32);
    let cell_z = span_z / ((size - 1) as f32);

    for gz in 0..size {
        for gx in 0..size {
            let u = (gx as f32) / ((size - 1) as f32);
            let v = (gz as f32) / ((size - 1) as f32);
            let x = center_x + (u - 0.5) * span_x;
            let z = center_z + (v - 0.5) * span_z;
            let y = height_at(gx, gz);

            let xm = gx.saturating_sub(1);
            let xp = (gx + 1).min(size - 1);
            let zm = gz.saturating_sub(1);
            let zp = (gz + 1).min(size - 1);

            let dhdx = (height_at(xp, gz) - height_at(xm, gz)) / (((xp - xm).max(1) as f32) * cell_x);
            let dhdz = (height_at(gx, zp) - height_at(gx, zm)) / (((zp - zm).max(1) as f32) * cell_z);
            let normal = Vec3::new(-dhdx, 1.0, -dhdz).normalize();
            let tangent = Vec3::new(1.0, dhdx, 0.0).normalize();

            vertices.push(Vertex {
                position: [x, y, z],
                normal: normal.to_array(),
                tangent: [tangent.x, tangent.y, tangent.z, 1.0],
                uv: [u, v],
            });
        }
    }

    let mut indices = Vec::with_capacity((size - 1) * (size - 1) * 6);
    for gz in 0..(size - 1) {
        for gx in 0..(size - 1) {
            let i0 = (gz * size + gx) as u32;
            let i1 = i0 + 1;
            let i2 = i0 + (size as u32);
            let i3 = i2 + 1;
            indices.extend_from_slice(&[i0, i2, i1, i1, i2, i3]);
        }
    }

    let vertex_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("shasta.massif.vertices"),
        size: (vertices.len() * std::mem::size_of::<Vertex>()) as u64,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&vertex_buffer, 0, bytemuck::cast_slice(&vertices));

    let index_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("shasta.massif.indices"),
        size: (indices.len() * std::mem::size_of::<u32>()) as u64,
        usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&index_buffer, 0, bytemuck::cast_slice(&indices));

    // Real NAS volcanic andesite (`dark_rock`) and glacier snow (`snow_02`)
    let rock_img = image::open(dark_rock_directory.join("dark_rock_diff_2k.jpg"))
        .ok()
        .map(|i| i.to_rgba8());
    let snow_img = image::open(snow_directory.join("snow_02_diff_2k.jpg"))
        .ok()
        .map(|i| i.to_rgba8());

    let tex_size = 1024u32;
    let mut albedo_rgba = vec![0u8; (tex_size * tex_size * 4) as usize];
    let mut normal_rgba = vec![0u8; (tex_size * tex_size * 4) as usize];
    let mut mr_rgba = vec![0u8; (tex_size * tex_size * 4) as usize];

    for py in 0..tex_size {
        let v = (py as f32 + 0.5) / (tex_size as f32);
        for px in 0..tex_size {
            let u = (px as f32 + 0.5) / (tex_size as f32);
            let h = sample_dem_bilinear(&grid, size, u, v);
            let eps = 1.0 / (size as f32);
            let hx = (sample_dem_bilinear(&grid, size, u + eps, v)
                - sample_dem_bilinear(&grid, size, u - eps, v))
                * (peak_relief / (2.0 * eps * span_x));
            let hz = (sample_dem_bilinear(&grid, size, u, v + eps)
                - sample_dem_bilinear(&grid, size, u, v - eps))
                * (peak_relief / (2.0 * eps * span_z));
            let slope_mag = (hx * hx + hz * hz).sqrt();

            // Glacial gully concavity (snow packs deeply inside couloirs and chutes)
            let h_avg = 0.25
                * (sample_dem_bilinear(&grid, size, u + eps * 1.6, v)
                    + sample_dem_bilinear(&grid, size, u - eps * 1.6, v)
                    + sample_dem_bilinear(&grid, size, u, v + eps * 1.6)
                    + sample_dem_bilinear(&grid, size, u, v - eps * 1.6));
            let gully = ((h_avg - h) * 26.0).clamp(-0.35, 0.45);
            let detail_noise = fbm(u * 42.0, v * 42.0);
            let canopy_speckle = fbm(u * 130.0, v * 130.0);

            let detail_u = (u * 22.0).fract();
            let detail_v = (v * 22.0).fract();
            let rock_sample = if let Some(ref img) = rock_img {
                let rx = ((detail_u * (img.width() as f32)) as u32).min(img.width() - 1);
                let ry = ((detail_v * (img.height() as f32)) as u32).min(img.height() - 1);
                let p = img.get_pixel(rx, ry);
                Vec3::new(p[0] as f32, p[1] as f32, p[2] as f32) / 255.0
            } else {
                Vec3::new(0.24, 0.23, 0.24)
            };
            let snow_sample = if let Some(ref img) = snow_img {
                let sx = ((detail_u * (img.width() as f32)) as u32).min(img.width() - 1);
                let sy = ((detail_v * (img.height() as f32)) as u32).min(img.height() - 1);
                let p = img.get_pixel(sx, sy);
                Vec3::new(p[0] as f32, p[1] as f32, p[2] as f32) / 255.0
            } else {
                Vec3::new(0.95, 0.97, 1.0)
            };

            // Rich textured subalpine conifer skirt (1,440-2,350m) with dark alpine pine clusters + volcanic scree
            let conifer_dark = Vec3::new(0.055, 0.095, 0.052) * (0.55 + 0.95 * canopy_speckle);
            let conifer_sun = Vec3::new(0.115, 0.165, 0.088) * (0.65 + 0.70 * detail_noise);
            let timberline_color = conifer_dark.lerp(conifer_sun, smoothstep(0.35, 0.72, canopy_speckle));

            // Volcanic hornblende andesite + reddish scoria crags (2,200-4,312m)
            let andesite_color = rock_sample * Vec3::new(0.76, 0.72, 0.74) * (0.72 + 0.56 * detail_noise);

            // Bright crisp Mount Shasta glacier snowfields & névé
            let glacier_color = snow_sample.lerp(Vec3::new(0.94, 0.96, 1.0), 0.45);

            let timber_break = 0.25 + (detail_noise - 0.5) * 0.09 - slope_mag * 0.14;
            let above_timber = smoothstep(timber_break, timber_break + 0.12, h);
            let mut color = timberline_color.lerp(andesite_color, above_timber);

            // Iconic Mount Shasta snowpack: reaches down gullies to h=0.28, blankets upper cone above h=0.40,
            // with dramatic dark volcanic lava ribs (Casaval Ridge, Sargents Ridge) breaking through steep slopes!
            let snow_thresh = 0.34 - gully * 0.48 + (detail_noise - 0.5) * 0.09 + (slope_mag - 0.38).max(0.0) * 0.65;
            let snow_mask = smoothstep(snow_thresh, snow_thresh + 0.09, h)
                * (1.0 - smoothstep(0.56, 0.88, slope_mag + (detail_noise - 0.5) * 0.18));
            color = color.lerp(glacier_color, snow_mask);

            let rough = (0.92 * (1.0 - snow_mask) + 0.48 * snow_mask).clamp(0.38, 0.96);

            let dst = ((py * tex_size + px) * 4) as usize;
            albedo_rgba[dst] = (color.x.clamp(0.0, 1.0) * 255.0) as u8;
            albedo_rgba[dst + 1] = (color.y.clamp(0.0, 1.0) * 255.0) as u8;
            albedo_rgba[dst + 2] = (color.z.clamp(0.0, 1.0) * 255.0) as u8;
            albedo_rgba[dst + 3] = 255;

            // Crisp micro-normal texture (canopy bump below timberline, sharp volcanic rock crags above)
            let bump_amp = if above_timber < 0.5 { 0.58 } else { 0.72 * (1.0 - 0.55 * snow_mask) };
            let nx = ((fbm(u * 95.0 + 0.4, v * 95.0) - fbm(u * 95.0 - 0.4, v * 95.0)) * 3.2 + (rock_sample.x - 0.5) * 0.5) * bump_amp;
            let ny = ((fbm(u * 95.0, v * 95.0 + 0.4) - fbm(u * 95.0, v * 95.0 - 0.4)) * 3.2 + (rock_sample.y - 0.5) * 0.5) * bump_amp;
            let micro_n = Vec3::new(nx.clamp(-0.75, 0.75), ny.clamp(-0.75, 0.75), 1.0).normalize();
            normal_rgba[dst] = ((micro_n.x * 0.5 + 0.5) * 255.0) as u8;
            normal_rgba[dst + 1] = ((micro_n.y * 0.5 + 0.5) * 255.0) as u8;
            normal_rgba[dst + 2] = ((micro_n.z * 0.5 + 0.5) * 255.0) as u8;
            normal_rgba[dst + 3] = 255;

            let r_byte = (rough * 255.0) as u8;
            mr_rgba[dst] = 255;
            mr_rgba[dst + 1] = r_byte;
            mr_rgba[dst + 2] = 0;
            mr_rgba[dst + 3] = 255;
        }
    }

    let albedo_tex = upload_rgba8_mipmapped(
        device,
        queue,
        "shasta.massif.albedo",
        tex_size,
        tex_size,
        &albedo_rgba,
        true,
        false,
    );
    let normal_tex = upload_rgba8_mipmapped(
        device,
        queue,
        "shasta.massif.normal",
        tex_size,
        tex_size,
        &normal_rgba,
        false,
        true,
    );
    let mr_tex = upload_rgba8_mipmapped(
        device,
        queue,
        "shasta.massif.mr",
        tex_size,
        tex_size,
        &mr_rgba,
        false,
        false,
    );

    let albedo_view = albedo_tex.create_view(&wgpu::TextureViewDescriptor::default());
    let normal_view = normal_tex.create_view(&wgpu::TextureViewDescriptor::default());
    let mr_view = mr_tex.create_view(&wgpu::TextureViewDescriptor::default());

    let uniform = MaterialUniform {
        base_color_factor: [1.0, 1.0, 1.0, 1.0],
        pbr_factors: [0.0, 1.0, 1.0, 1.0],
        foliage_params: [0.0, 0.0, 0.0, 0.0],
        emissive_factor: [0.0, 0.0, 0.0, 1.0],
    };
    let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("shasta.massif.uniform"),
        size: std::mem::size_of::<MaterialUniform>() as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    queue.write_buffer(&uniform_buffer, 0, bytemuck::bytes_of(&uniform));

    let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("shasta.massif.bg"),
        layout: material_bgl,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: uniform_buffer.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::TextureView(&albedo_view),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: wgpu::BindingResource::TextureView(&normal_view),
            },
            wgpu::BindGroupEntry {
                binding: 3,
                resource: wgpu::BindingResource::TextureView(&mr_view),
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
        min_bounds: Vec3::new(center_x - span_x * 0.5, base_y, center_z - span_z * 0.5),
        max_bounds: Vec3::new(
            center_x + span_x * 0.5,
            base_y + peak_relief,
            center_z + span_z * 0.5,
        ),
    };

    let material = GpuMaterial {
        name: "usgs_mount_shasta_massif".to_string(),
        bind_group,
        is_alpha_masked: false,
        double_sided: false,
        _textures: vec![albedo_tex, normal_tex, mr_tex],
        _uniform_buffer: uniform_buffer,
    };

    Ok((primitive, material))
}
