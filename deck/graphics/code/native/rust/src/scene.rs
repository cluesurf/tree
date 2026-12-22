use anyhow::Result;
use glam::{Mat4, Quat, Vec3};
use std::path::Path;

use crate::assets::{
    build_shasta_creek_water, build_woodland_terrain, load_gltf_asset, shasta_creek_center_x,
    woodland_terrain_height, DefaultTextures, GpuMaterial, GpuMeshPrimitive, InstanceRaw,
    LoadedGltfAsset,
};
use crate::shasta_dem::build_shasta_massif;

pub struct DrawBatch {
    pub asset_index: usize,
    pub primitive_index: usize,
    pub instance_buffer: wgpu::Buffer,
    pub instance_count: u32,
}

pub struct WoodlandScene {
    pub assets: Vec<LoadedGltfAsset>,
    pub terrain_primitive: GpuMeshPrimitive,
    pub terrain_material: GpuMaterial,
    pub terrain_instance_buffer: wgpu::Buffer,
    pub creek_primitive: GpuMeshPrimitive,
    pub creek_material: GpuMaterial,
    pub massif_primitive: GpuMeshPrimitive,
    pub massif_material: GpuMaterial,
    pub batches: Vec<DrawBatch>,
}

struct DeterministicRng {
    state: u64,
}

impl DeterministicRng {
    fn new(seed: u64) -> Self {
        Self { state: seed | 1 }
    }

    fn next_u32(&mut self) -> u32 {
        self.state = self
            .state
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (self.state >> 32) as u32
    }

    fn next_f32(&mut self) -> f32 {
        (self.next_u32() as f32) / (u32::MAX as f32)
    }

    fn range(&mut self, low: f32, high: f32) -> f32 {
        low + (high - low) * self.next_f32()
    }
}

fn grounded_transform(
    x: f32,
    z: f32,
    min_y: f32,
    sink_offset: f32,
    yaw: f32,
    tilt_x: f32,
    tilt_z: f32,
    scale: Vec3,
) -> Mat4 {
    let ground_y = woodland_terrain_height(x, z);
    let y = ground_y - min_y * scale.y - sink_offset;
    let rotation =
        Quat::from_rotation_y(yaw) * Quat::from_rotation_x(tilt_x) * Quat::from_rotation_z(tilt_z);
    Mat4::from_scale_rotation_translation(scale, rotation, Vec3::new(x, y, z))
}

fn push_mesh_instances(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    assets: &[LoadedGltfAsset],
    asset_index: usize,
    mesh_index: usize,
    instances: &[InstanceRaw],
    batches: &mut Vec<DrawBatch>,
) {
    if instances.is_empty() {
        return;
    }
    let asset = &assets[asset_index];
    if mesh_index >= asset.mesh_primitive_ranges.len() {
        return;
    }
    let (start, end) = asset.mesh_primitive_ranges[mesh_index];
    let instance_buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("scene.instances"),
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

impl WoodlandScene {
    #[allow(clippy::too_many_arguments)]
    pub fn load(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        material_bgl: &wgpu::BindGroupLayout,
        defaults: &DefaultTextures,
        polyhaven_root: &Path,
        terrain_pbr_directory: &Path,
        shasta_dem_path: &Path,
        dark_rock_directory: &Path,
        snow_directory: &Path,
    ) -> Result<Self> {
        // 15 real scanned Mount Shasta montane flora & volcanic geology assets
        let model_specs: &[(&str, Option<&[usize]>)] = &[
            ("fir_tree_01", Some(&[2])),            // 0: 14.5m mature Cascade conifer (505k tris)
            ("fir_sapling_medium", Some(&[1, 2])),  // 1: 7.8m & 5.9m mid-story Cascade firs
            ("pine_sapling_small", None),           // 2: Real 3D pine-needle Ponderosa saplings
            ("tree_small_02", None),                // 3: Broadleaf California Black Oak framing
            ("tree_stump_01", None),                // 4: Hero mossy conifer stump
            ("dead_tree_trunk", None),              // 5: 3.05m fallen weathered pine log
            ("pine_roots", None),                   // 6: Exposed gnarled pine roots
            ("rock_moss_set_01", None),             // 7: 6 mossy volcanic andesite boulders
            ("rock_moss_set_02", None),             // 8: 7 mossy volcanic andesite boulders
            ("fern_02", None),                      // 9: 4 Western Bracken / sword fern forms
            ("shrub_01", None),                     // 10: White mountain wildflowers
            ("shrub_02", None),                     // 11: 4 dense montane understory bushes
            ("grass_medium_01", None),              // 12: 17 montane forest bunchgrass tufts
            ("moss_01", None),                      // 13: 12 cushion moss patches
            ("dry_branches_medium_01", None),       // 14: 3 fallen conifer limbs
        ];

        let mut assets = Vec::with_capacity(model_specs.len());
        for &(id, filter) in model_specs {
            let path = polyhaven_root
                .join("models")
                .join(id)
                .join(format!("{id}_2k.gltf"));
            assets.push(load_gltf_asset(
                device,
                queue,
                material_bgl,
                defaults,
                &path,
                filter,
            )?);
        }

        let (terrain_primitive, terrain_material) = build_woodland_terrain(
            device,
            queue,
            material_bgl,
            defaults,
            terrain_pbr_directory,
        )?;
        let (creek_primitive, creek_material) =
            build_shasta_creek_water(device, queue, material_bgl, defaults);
        let (massif_primitive, massif_material) = build_shasta_massif(
            device,
            queue,
            material_bgl,
            defaults,
            shasta_dem_path,
            dark_rock_directory,
            snow_directory,
        )?;

        let terrain_instance = [InstanceRaw::from_matrix(Mat4::IDENTITY, Vec3::ONE)];
        let terrain_instance_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("terrain.instance"),
            size: std::mem::size_of::<InstanceRaw>() as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        queue.write_buffer(
            &terrain_instance_buffer,
            0,
            bytemuck::cast_slice(&terrain_instance),
        );

        let mut rng = DeterministicRng::new(20261221);
        let mut batches = Vec::new();

        // 0. Towering mature Cascade conifers (`fir_tree_01`, 14.5m -> 15..24m)
        // Framed along left and right valley slopes leaving an open central vista toward Mount Shasta!
        let fir_min_y = assets[0].mesh_min_y[0];
        let mut tall_conifers = Vec::new();
        let hero_conifers: &[(f32, f32, f32, f32)] = &[
            // Left valley framing corridor
            (-7.8, -4.5, 1.24, 0.55),
            (-12.5, -12.0, 1.42, 2.10),
            (-6.8, -19.5, 1.32, 4.05),
            (-16.5, -24.0, 1.52, 1.30),
            (-10.5, -34.0, 1.48, 3.25),
            (-21.0, -38.0, 1.62, 5.10),
            (-14.0, -52.0, 1.58, 0.85),
            (-26.0, -58.0, 1.68, 2.75),
            (-12.2, 5.5, 1.18, 4.65),
            (-16.8, 14.0, 1.35, 1.95),
            // Right valley framing corridor (beyond creek)
            (10.8, -3.5, 1.28, 3.80),
            (14.8, -11.5, 1.45, 0.90),
            (10.2, -21.0, 1.36, 5.20),
            (18.5, -26.0, 1.54, 2.40),
            (14.5, -37.0, 1.50, 1.15),
            (24.0, -44.0, 1.66, 4.30),
            (19.5, -58.0, 1.60, 0.45),
            (12.8, 7.2, 1.22, 3.10),
            (18.0, 15.5, 1.34, 5.45),
            // Distant valley floor flank skirts framing base of Mount Shasta
            (-32.0, -76.0, 1.75, 1.70),
            (-19.5, -78.0, 1.65, 3.90),
            (24.0, -76.0, 1.72, 2.25),
            (36.0, -72.0, 1.78, 4.85),
        ];
        for &(x, z, s, yaw) in hero_conifers {
            let scale = Vec3::new(s * rng.range(0.94, 1.08), s, s * rng.range(0.94, 1.08));
            let tint = Vec3::new(
                rng.range(0.84, 1.04),
                rng.range(0.90, 1.06),
                rng.range(0.84, 1.02),
            );
            tall_conifers.push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    fir_min_y,
                    0.18,
                    yaw,
                    rng.range(-0.03, 0.03),
                    rng.range(-0.03, 0.03),
                    scale,
                ),
                tint,
            ));
        }
        // Dense Cascade conifer forest carpeting both valley flanks and background treeline (leaving V-window to Mount Shasta)
        for _ in 0..42 {
            let side = if rng.next_f32() < 0.5 { -1.0 } else { 1.0 };
            let z = rng.range(-92.0, 16.0);
            let min_x = if z < -28.0 {
                // Keep a natural scenic corridor to Mount Shasta's snow cone while filling left/right ridges
                10.5
            } else {
                8.5
            };
            let x = side * rng.range(min_x, 56.0);
            if (x - shasta_creek_center_x(z)).abs() < 2.6 {
                continue;
            }
            let s = rng.range(1.15, 1.85);
            let scale = Vec3::new(s * rng.range(0.92, 1.12), s, s * rng.range(0.92, 1.12));
            let tint = Vec3::new(
                rng.range(0.76, 0.98),
                rng.range(0.84, 1.02),
                rng.range(0.78, 0.96),
            );
            tall_conifers.push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    fir_min_y,
                    0.22,
                    rng.range(0.0, std::f32::consts::TAU),
                    rng.range(-0.04, 0.04),
                    rng.range(-0.04, 0.04),
                    scale,
                ),
                tint,
            ));
        }
        // Low-to-mid distant conifer skirt across z = -42..-98 to mask the terrain-to-volcano seam seamlessly!
        for i in 0..22 {
            let x = -46.0 + (i as f32) * 4.4 + rng.range(-1.4, 1.4);
            let z = rng.range(-96.0, -48.0);
            let s = rng.range(1.05, 1.48);
            tall_conifers.push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    fir_min_y,
                    0.25,
                    rng.range(0.0, std::f32::consts::TAU),
                    0.0,
                    0.0,
                    Vec3::splat(s),
                ),
                Vec3::new(0.76, 0.84, 0.78),
            ));
        }
        push_mesh_instances(device, queue, &assets, 0, 0, &tall_conifers, &mut batches);

        // 1. Mid-story Cascade firs (`fir_sapling_medium`, 6..11m) adding lush depth layers
        let mid_fir_count = assets[1].mesh_primitive_ranges.len();
        let mut mid_fir_groups: Vec<Vec<InstanceRaw>> = vec![Vec::new(); mid_fir_count];
        let mid_firs: &[(f32, f32, f32, usize, f32)] = &[
            (-5.4, -7.8, 1.15, 0, 1.20),
            (-9.6, -15.5, 1.28, 1, 3.45),
            (-14.2, -3.2, 1.22, 0, 5.10),
            (-8.8, 1.8, 1.05, 1, 2.30),
            (-11.5, -28.0, 1.38, 0, 0.70),
            (-22.0, -18.0, 1.35, 1, 4.10),
            (8.6, -8.5, 1.18, 0, 2.75),
            (12.2, -16.8, 1.32, 1, 0.45),
            (9.8, 2.4, 1.08, 0, 4.90),
            (16.5, -6.5, 1.28, 1, 1.65),
            (15.5, -30.5, 1.40, 0, 3.60),
            (22.5, -19.0, 1.34, 1, 5.55),
            (-5.2, -38.0, 1.32, 0, 2.05),
            (6.8, -42.0, 1.36, 1, 4.40),
            (-17.5, -46.0, 1.45, 0, 1.15),
            (17.0, -48.0, 1.42, 1, 3.15),
        ];
        for &(x, z, s, mesh_idx, yaw) in mid_firs {
            let idx = mesh_idx % mid_fir_count;
            let min_y = assets[1].mesh_min_y[idx];
            mid_fir_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    min_y,
                    0.12,
                    yaw,
                    rng.range(-0.04, 0.04),
                    rng.range(-0.04, 0.04),
                    Vec3::splat(s),
                ),
                Vec3::new(rng.range(0.86, 1.05), rng.range(0.92, 1.06), rng.range(0.84, 1.00)),
            ));
        }
        // Dense mid-story conifer fill on valley slopes & behind the creek bend
        for i in 0..38 {
            let x = rng.range(-48.0, 48.0);
            let z = rng.range(-68.0, 14.0);
            if (x.abs() < 6.5 && z > -26.0) || (x - shasta_creek_center_x(z)).abs() < 2.4 {
                continue;
            }
            let idx = i % mid_fir_count;
            let min_y = assets[1].mesh_min_y[idx];
            let s = rng.range(0.95, 1.55);
            mid_fir_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    min_y,
                    0.16,
                    rng.range(0.0, std::f32::consts::TAU),
                    rng.range(-0.04, 0.04),
                    rng.range(-0.04, 0.04),
                    Vec3::splat(s),
                ),
                Vec3::new(rng.range(0.78, 1.00), rng.range(0.86, 1.04), rng.range(0.78, 0.96)),
            ));
        }
        for (mesh_idx, group) in mid_fir_groups.iter().enumerate() {
            push_mesh_instances(device, queue, &assets, 1, mesh_idx, group, &mut batches);
        }

        // 2. Young Ponderosa pine saplings (`pine_sapling_small`, real 3D pine needles!)
        // Hero macro pine right beside the mossy stump so the 16-20s macro shot reveals real 3D needles!
        let pine_sap_count = assets[2].mesh_primitive_ranges.len();
        let mut pine_sap_groups: Vec<Vec<InstanceRaw>> = vec![Vec::new(); pine_sap_count];
        let hero_pine_saplings: &[(f32, f32, f32, usize, f32)] = &[
            (-0.62, 0.50, 0.62, 1, 0.85), // Hero macro young pine right in front of macro camera!
            (-1.95, -0.85, 1.25, 0, 2.40),
            (1.65, 1.45, 1.05, 2, 4.15),
            (-3.45, 2.15, 1.38, 1, 1.15),
            (2.85, -4.65, 1.42, 0, 5.20),
            (-4.25, -4.10, 1.55, 2, 3.30),
            (6.85, 1.35, 1.48, 1, 0.60),
            (7.45, -5.20, 1.65, 0, 2.85),
            (-2.85, -10.5, 1.85, 2, 4.50),
            (6.20, -13.5, 1.75, 1, 1.75),
        ];
        for &(x, z, s, mesh_idx, yaw) in hero_pine_saplings {
            let idx = mesh_idx % pine_sap_count;
            let min_y = assets[2].mesh_min_y[idx];
            pine_sap_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    min_y,
                    0.04,
                    yaw,
                    rng.range(-0.04, 0.04),
                    rng.range(-0.04, 0.04),
                    Vec3::splat(s),
                ),
                Vec3::new(rng.range(0.90, 1.08), rng.range(0.95, 1.08), rng.range(0.84, 1.00)),
            ));
        }
        for (mesh_idx, group) in pine_sap_groups.iter().enumerate() {
            push_mesh_instances(device, queue, &assets, 2, mesh_idx, group, &mut batches);
        }

        // 3. California Black Oak (`tree_small_02`, spreading broadleaf deciduous crowns at sunny glade margins)
        let oak_min_y = assets[3].mesh_min_y[0];
        let mut oak_instances = Vec::new();
        let oaks: &[(f32, f32, f32, f32)] = &[
            (-5.8, 3.8, 1.45, 0.90),
            (8.2, 4.6, 1.52, 3.20),
            (-9.2, -9.8, 1.68, 2.15),
            (11.4, -14.2, 1.62, 4.75),
            (-7.4, -27.5, 1.75, 1.35),
            (9.6, -29.0, 1.70, 5.40),
        ];
        for &(x, z, s, yaw) in oaks {
            oak_instances.push(InstanceRaw::from_matrix(
                grounded_transform(x, z, oak_min_y, 0.08, yaw, 0.02, -0.02, Vec3::splat(s)),
                Vec3::new(0.98, 0.96, 0.84),
            ));
        }
        push_mesh_instances(device, queue, &assets, 3, 0, &oak_instances, &mut batches);

        // 4. Hero mossy conifer stump (`tree_stump_01`)
        let stump_min_y = assets[4].mesh_min_y[0];
        let stump_instances = vec![
            InstanceRaw::from_matrix(
                grounded_transform(0.0, 0.0, stump_min_y, 0.04, 0.72, 0.015, -0.015, Vec3::splat(0.98)),
                Vec3::new(1.0, 0.99, 0.96),
            ),
            InstanceRaw::from_matrix(
                grounded_transform(-4.85, -3.15, stump_min_y, 0.05, 2.65, -0.02, 0.02, Vec3::splat(1.12)),
                Vec3::new(0.92, 0.94, 0.90),
            ),
        ];
        push_mesh_instances(device, queue, &assets, 4, 0, &stump_instances, &mut batches);

        // 5. Fallen weathered conifer logs (`dead_tree_trunk`, 3.05m long)
        let log_min_y = assets[5].mesh_min_y[0];
        let log_instances = vec![
            InstanceRaw::from_matrix(
                grounded_transform(2.15, -1.85, log_min_y, 0.05, 0.58, 0.03, -0.04, Vec3::splat(1.15)),
                Vec3::new(0.96, 0.95, 0.92),
            ),
            InstanceRaw::from_matrix(
                grounded_transform(-3.95, -8.45, log_min_y, 0.06, 2.35, -0.02, 0.03, Vec3::splat(1.32)),
                Vec3::new(0.90, 0.90, 0.88),
            ),
        ];
        push_mesh_instances(device, queue, &assets, 5, 0, &log_instances, &mut batches);

        // 6. Exposed gnarled mossy pine roots (`pine_roots`) around stump and foreground conifer bases
        let root_count = assets[6].mesh_primitive_ranges.len();
        let mut root_groups: Vec<Vec<InstanceRaw>> = vec![Vec::new(); root_count];
        let hero_roots: &[(f32, f32, f32, usize, f32)] = &[
            (-0.42, 0.45, 0.92, 0, 0.45),
            (0.45, -0.42, 0.85, 1, 2.20),
            (-5.15, -7.25, 1.25, 0, 1.35),
            (-7.35, -4.15, 1.35, 1, 3.85),
        ];
        for &(x, z, s, mesh_idx, yaw) in hero_roots {
            let idx = mesh_idx % root_count;
            let min_y = assets[6].mesh_min_y[idx];
            root_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(x, z, min_y, 0.02, yaw, 0.0, 0.0, Vec3::splat(s)),
                Vec3::new(0.95, 0.94, 0.92),
            ));
        }
        for (mesh_idx, group) in root_groups.iter().enumerate() {
            push_mesh_instances(device, queue, &assets, 6, mesh_idx, group, &mut batches);
        }

        // 7 & 8. Mossy volcanic hornblende andesite boulders (`rock_moss_set_01` & `02`)
        // Lining both banks of the snowmelt creek and framing the clearing at metric-accurate scale!
        let r1_count = assets[7].mesh_primitive_ranges.len();
        let mut r1_groups: Vec<Vec<InstanceRaw>> = vec![Vec::new(); r1_count];
        let r2_count = assets[8].mesh_primitive_ranges.len();
        let mut r2_groups: Vec<Vec<InstanceRaw>> = vec![Vec::new(); r2_count];

        // Creek-bank volcanic boulders deeply embedded along both edges of the snowmelt stream
        for i in 0..64 {
            let z = -42.0 + (i as f32) * 0.92 + rng.range(-0.28, 0.28);
            let cx = shasta_creek_center_x(z);
            let side = if i % 2 == 0 { -1.0 } else { 1.0 };
            let offset = side * rng.range(1.15, 1.95);
            let x = cx + offset;
            let yaw = rng.range(0.0, std::f32::consts::TAU);
            if i % 2 == 0 {
                let idx = i % r1_count;
                let min_y = assets[7].mesh_min_y[idx];
                let s = rng.range(0.18, 0.36);
                r1_groups[idx].push(InstanceRaw::from_matrix(
                    grounded_transform(x, z, min_y, 0.28 * s, yaw, rng.range(-0.08, 0.08), rng.range(-0.08, 0.08), Vec3::splat(s)),
                    Vec3::new(rng.range(0.68, 0.86), rng.range(0.70, 0.88), rng.range(0.70, 0.86)),
                ));
            } else {
                let idx = i % r2_count;
                let min_y = assets[8].mesh_min_y[idx];
                let s = rng.range(0.20, 0.42);
                r2_groups[idx].push(InstanceRaw::from_matrix(
                    grounded_transform(x, z, min_y, 0.26 * s, yaw, rng.range(-0.08, 0.08), rng.range(-0.08, 0.08), Vec3::splat(s)),
                    Vec3::new(rng.range(0.68, 0.86), rng.range(0.70, 0.88), rng.range(0.70, 0.86)),
                ));
            }
        }
        // Upland glade volcanic outcrops (kept well clear of macro sightline!)
        let upland_rocks: &[(f32, f32, f32, usize, bool)] = &[
            (-2.65, -0.95, 0.34, 0, true),
            (-3.25, 1.35, 0.28, 2, false),
            (1.65, 0.85, 0.26, 3, true),
            (0.95, -2.45, 0.32, 4, false),
            (-1.85, -3.45, 0.36, 1, true),
            (-5.45, 0.45, 0.44, 5, false),
            (8.25, -2.15, 0.48, 2, true),
            (-4.25, -12.5, 0.52, 0, false),
            (1.85, -14.2, 0.46, 3, true),
        ];
        for &(x, z, s, m_idx, use_set_1) in upland_rocks {
            let yaw = rng.range(0.0, std::f32::consts::TAU);
            if use_set_1 {
                let idx = m_idx % r1_count;
                let min_y = assets[7].mesh_min_y[idx];
                r1_groups[idx].push(InstanceRaw::from_matrix(
                    grounded_transform(x, z, min_y, 0.12 * s, yaw, 0.04, -0.04, Vec3::splat(s)),
                    Vec3::new(0.84, 0.86, 0.84),
                ));
            } else {
                let idx = m_idx % r2_count;
                let min_y = assets[8].mesh_min_y[idx];
                r2_groups[idx].push(InstanceRaw::from_matrix(
                    grounded_transform(x, z, min_y, 0.10 * s, yaw, -0.04, 0.04, Vec3::splat(s)),
                    Vec3::new(0.84, 0.86, 0.84),
                ));
            }
        }
        for (mesh_idx, group) in r1_groups.iter().enumerate() {
            push_mesh_instances(device, queue, &assets, 7, mesh_idx, group, &mut batches);
        }
        for (mesh_idx, group) in r2_groups.iter().enumerate() {
            push_mesh_instances(device, queue, &assets, 8, mesh_idx, group, &mut batches);
        }

        // 9. Western Bracken & Imbricate Sword Ferns (`fern_02`)
        let fern_count = assets[9].mesh_primitive_ranges.len();
        let mut fern_groups: Vec<Vec<InstanceRaw>> = vec![Vec::new(); fern_count];
        let hero_ferns: &[(f32, f32, f32, usize)] = &[
            (-0.78, 0.12, 0.88, 0),
            (0.28, 0.72, 0.82, 1),
            (-0.98, -0.45, 1.02, 2),
            (0.82, 0.25, 0.94, 3),
            (1.38, -0.95, 1.12, 0),
            (2.25, -0.45, 1.06, 1),
            (-1.62, 0.78, 1.05, 2),
            (-0.25, -0.92, 0.96, 3),
            (0.75, -1.25, 1.08, 0),
            (2.95, 0.65, 1.14, 1),
            (3.15, -2.85, 1.18, 2),
            (5.95, -1.25, 1.12, 3),
        ];
        for &(x, z, s, m_idx) in hero_ferns {
            let idx = m_idx % fern_count;
            let min_y = assets[9].mesh_min_y[idx];
            fern_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(x, z, min_y, 0.02, rng.range(0.0, std::f32::consts::TAU), rng.range(-0.06, 0.06), rng.range(-0.06, 0.06), Vec3::splat(s)),
                Vec3::new(rng.range(0.88, 1.06), rng.range(0.94, 1.08), rng.range(0.82, 1.00)),
            ));
        }
        for i in 0..95 {
            let x = rng.range(-15.5, 15.5);
            let z = rng.range(-26.0, 10.5);
            // Keep creek channel center and direct macro camera spot open
            if (x - shasta_creek_center_x(z)).abs() < 1.35 || (x + 1.05).hypot(z - 1.08) < 0.75 {
                continue;
            }
            let idx = i % fern_count;
            let min_y = assets[9].mesh_min_y[idx];
            let s = rng.range(0.78, 1.42);
            fern_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(x, z, min_y, 0.02, rng.range(0.0, std::f32::consts::TAU), rng.range(-0.08, 0.08), rng.range(-0.08, 0.08), Vec3::splat(s)),
                Vec3::new(rng.range(0.84, 1.06), rng.range(0.90, 1.08), rng.range(0.78, 0.98)),
            ));
        }
        for (mesh_idx, group) in fern_groups.iter().enumerate() {
            push_mesh_instances(device, queue, &assets, 9, mesh_idx, group, &mut batches);
        }

        // 10. White Mountain Wildflowers (`shrub_01`) around macro stump, creek banks, and sunny clearing
        let flower_min_y = assets[10].mesh_min_y[0];
        let mut flower_instances = Vec::new();
        let hero_flowers: &[(f32, f32, f32, f32)] = &[
            (-0.18, 0.56, 0.85, 0.40),
            (-0.52, 0.82, 0.78, 1.90),
            (0.62, 0.52, 0.92, 3.10),
            (1.95, 0.25, 1.05, 4.50),
            (-1.45, -0.25, 0.96, 2.25),
        ];
        for &(x, z, s, yaw) in hero_flowers {
            flower_instances.push(InstanceRaw::from_matrix(
                grounded_transform(x, z, flower_min_y, 0.02, yaw, 0.0, 0.0, Vec3::splat(s)),
                Vec3::new(1.0, 1.0, 0.96),
            ));
        }
        for _ in 0..42 {
            let x = rng.range(-12.5, 12.5);
            let z = rng.range(-18.0, 8.5);
            if (x - shasta_creek_center_x(z)).abs() < 1.45 || (x + 1.05).hypot(z - 1.08) < 0.85 {
                continue;
            }
            let s = rng.range(0.85, 1.45);
            flower_instances.push(InstanceRaw::from_matrix(
                grounded_transform(x, z, flower_min_y, 0.03, rng.range(0.0, std::f32::consts::TAU), 0.0, 0.0, Vec3::splat(s)),
                Vec3::new(rng.range(0.86, 1.04), rng.range(0.90, 1.06), rng.range(0.82, 1.00)),
            ));
        }
        push_mesh_instances(device, queue, &assets, 10, 0, &flower_instances, &mut batches);

        // 11. Montane Chaparral / Manzanita-scale Understory Bushes (`shrub_02`, 4 lush forms, 1.2..1.7m)
        let bush_count = assets[11].mesh_primitive_ranges.len();
        let mut bush_groups: Vec<Vec<InstanceRaw>> = vec![Vec::new(); bush_count];
        for i in 0..135 {
            let x = rng.range(-38.0, 38.0);
            let z = rng.range(-64.0, 14.0);
            // Keep immediate central macro glade & creek channel open, fill mid/far understory densely!
            if (x.abs() < 3.8 && z > -10.0) || (x - shasta_creek_center_x(z)).abs() < 1.9 {
                continue;
            }
            let idx = i % bush_count;
            let min_y = assets[11].mesh_min_y[idx];
            let s = rng.range(0.85, 1.65);
            bush_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(x, z, min_y, 0.08, rng.range(0.0, std::f32::consts::TAU), rng.range(-0.06, 0.06), rng.range(-0.06, 0.06), Vec3::splat(s)),
                Vec3::new(rng.range(0.72, 0.96), rng.range(0.80, 1.02), rng.range(0.68, 0.90)),
            ));
        }
        for (mesh_idx, group) in bush_groups.iter().enumerate() {
            push_mesh_instances(device, queue, &assets, 11, mesh_idx, group, &mut batches);
        }

        // 12. Montane Forest Bunchgrass (`grass_medium_01`, 17 distinct real grass tufts!)
        let grass_count = assets[12].mesh_primitive_ranges.len();
        let mut grass_groups: Vec<Vec<InstanceRaw>> = vec![Vec::new(); grass_count];
        // Dense hero tufts right around the macro stump, pine sapling, and creek edges
        for i in 0..280 {
            let (x, z) = if i < 48 {
                let a = rng.range(0.0, std::f32::consts::TAU);
                let r = rng.range(0.45, 3.4);
                (a.cos() * r, a.sin() * r)
            } else if i < 110 {
                // Lush riparian grass right along creek edges
                let z = rng.range(-36.0, 14.0);
                let side = if i % 2 == 0 { -1.0 } else { 1.0 };
                (shasta_creek_center_x(z) + side * rng.range(1.25, 2.35), z)
            } else {
                (rng.range(-24.0, 24.0), rng.range(-42.0, 12.5))
            };
            if (x - shasta_creek_center_x(z)).abs() < 1.15 {
                continue;
            }
            let idx = i % grass_count;
            let min_y = assets[12].mesh_min_y[idx];
            let s = rng.range(1.25, 2.45);
            grass_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(x, z, min_y, 0.01, rng.range(0.0, std::f32::consts::TAU), rng.range(-0.08, 0.08), rng.range(-0.08, 0.08), Vec3::splat(s)),
                Vec3::new(rng.range(0.84, 1.06), rng.range(0.90, 1.08), rng.range(0.68, 0.88)),
            ));
        }
        for (mesh_idx, group) in grass_groups.iter().enumerate() {
            push_mesh_instances(device, queue, &assets, 12, mesh_idx, group, &mut batches);
        }

        // 13. Real Forest Cushion Moss (`moss_01`, 12 forms) around stump, creek stones, and macro zone
        let moss_count = assets[13].mesh_primitive_ranges.len();
        let mut moss_groups: Vec<Vec<InstanceRaw>> = vec![Vec::new(); moss_count];
        for i in 0..64 {
            let a = rng.range(0.0, std::f32::consts::TAU);
            let r = if i < 24 {
                rng.range(0.45, 2.2)
            } else {
                rng.range(2.2, 8.5)
            };
            let x = a.cos() * r;
            let z = a.sin() * r;
            if (x - shasta_creek_center_x(z)).abs() < 1.2 {
                continue;
            }
            let idx = i % moss_count;
            let min_y = assets[13].mesh_min_y[idx];
            let s = rng.range(1.4, 2.8);
            moss_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(x, z, min_y, 0.005, rng.range(0.0, std::f32::consts::TAU), 0.0, 0.0, Vec3::splat(s)),
                Vec3::new(rng.range(0.82, 1.04), rng.range(0.92, 1.08), rng.range(0.74, 0.94)),
            ));
        }
        for (mesh_idx, group) in moss_groups.iter().enumerate() {
            push_mesh_instances(device, queue, &assets, 13, mesh_idx, group, &mut batches);
        }

        // 14. Fallen dry conifer branches (`dry_branches_medium_01`)
        let branch_count = assets[14].mesh_primitive_ranges.len();
        let mut branch_groups: Vec<Vec<InstanceRaw>> = vec![Vec::new(); branch_count];
        for i in 0..34 {
            let x = rng.range(-11.0, 11.0);
            let z = rng.range(-16.0, 8.0);
            if (x - shasta_creek_center_x(z)).abs() < 1.35 {
                continue;
            }
            let idx = i % branch_count;
            let min_y = assets[14].mesh_min_y[idx];
            let s = rng.range(0.75, 1.30);
            branch_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(x, z, min_y, 0.02, rng.range(0.0, std::f32::consts::TAU), rng.range(-0.05, 0.05), rng.range(-0.05, 0.05), Vec3::splat(s)),
                Vec3::new(rng.range(0.86, 1.02), rng.range(0.86, 1.00), rng.range(0.82, 0.96)),
            ));
        }
        for (mesh_idx, group) in branch_groups.iter().enumerate() {
            push_mesh_instances(device, queue, &assets, 14, mesh_idx, group, &mut batches);
        }

        Ok(Self {
            assets,
            terrain_primitive,
            terrain_material,
            terrain_instance_buffer,
            creek_primitive,
            creek_material,
            massif_primitive,
            massif_material,
            batches,
        })
    }
}
