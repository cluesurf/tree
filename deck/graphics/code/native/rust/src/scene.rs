use anyhow::Result;
use glam::{Mat4, Quat, Vec3};
use std::path::Path;

use crate::assets::{
    build_woodland_terrain, load_gltf_asset, woodland_terrain_height, DefaultTextures, GpuMaterial,
    GpuMeshPrimitive, InstanceRaw, LoadedGltfAsset,
};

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
    pub fn load(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        material_bgl: &wgpu::BindGroupLayout,
        defaults: &DefaultTextures,
        polyhaven_root: &Path,
        terrain_pbr_directory: &Path,
    ) -> Result<Self> {
        let model_ids = [
            "tree_small_02",
            "tree_stump_01",
            "rock_moss_set_01",
            "fern_02",
            "shrub_01",
            "dry_branches_medium_01",
        ];

        let mut assets = Vec::with_capacity(model_ids.len());
        for id in model_ids {
            let path = polyhaven_root
                .join("models")
                .join(id)
                .join(format!("{id}_2k.gltf"));
            assets.push(load_gltf_asset(device, queue, material_bgl, defaults, &path)?);
        }

        let (terrain_primitive, terrain_material) = build_woodland_terrain(
            device,
            queue,
            material_bgl,
            defaults,
            terrain_pbr_directory,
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

        // 0. Hero framing trees + dense multi-ring woodland enclosure (`tree_small_02`, ~4.56m base height)
        let tree_min_y = assets[0].mesh_min_y[0];
        let mut tree_instances = Vec::new();
        let hero_trees: &[(f32, f32, f32, f32)] = &[
            (-3.2, -3.4, 1.48, 0.55),
            (3.4, -3.1, 1.54, 2.25),
            (-5.4, -0.4, 1.58, 1.15),
            (5.3, -0.2, 1.50, 3.90),
            (-0.6, -6.2, 1.66, 5.10),
            (-5.6, -5.8, 1.72, 2.75),
            (5.8, -5.6, 1.64, 0.90),
            (-7.8, 2.2, 1.55, 4.30),
            (7.6, 2.4, 1.52, 1.70),
            (-4.8, 5.6, 1.42, 3.20),
            (5.2, 6.1, 1.48, 5.55),
            (-8.4, -3.8, 1.78, 0.35),
            (8.5, -4.0, 1.74, 2.60),
            (-3.2, -9.6, 1.88, 4.80),
            (3.4, -9.8, 1.84, 1.40),
            (0.1, -11.4, 1.96, 3.50),
        ];
        for &(x, z, s, yaw) in hero_trees {
            let scale = Vec3::new(s * rng.range(0.95, 1.06), s, s * rng.range(0.95, 1.06));
            let tint = Vec3::new(
                rng.range(0.88, 1.06),
                rng.range(0.92, 1.05),
                rng.range(0.86, 1.02),
            );
            tree_instances.push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    tree_min_y,
                    0.08,
                    yaw,
                    rng.range(-0.04, 0.04),
                    rng.range(-0.04, 0.04),
                    scale,
                ),
                tint,
            ));
        }
        // Balanced outer woodland ring (16 well-spaced trees) for full enclosure at 60+ FPS
        let outer_count = 16;
        for i in 0..outer_count {
            let base_angle = ((i as f32) / (outer_count as f32)) * std::f32::consts::TAU;
            let angle = base_angle + rng.range(-0.14, 0.14);
            let radius = rng.range(10.5, 16.5);
            let x = angle.cos() * radius;
            let z = angle.sin() * radius - 1.5;
            let s = rng.range(1.68, 2.22);
            let scale = Vec3::new(s * rng.range(0.92, 1.12), s, s * rng.range(0.92, 1.12));
            let tint = Vec3::new(
                rng.range(0.80, 1.02),
                rng.range(0.84, 1.02),
                rng.range(0.78, 0.96),
            );
            tree_instances.push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    tree_min_y,
                    0.12,
                    rng.range(0.0, std::f32::consts::TAU),
                    rng.range(-0.05, 0.05),
                    rng.range(-0.05, 0.05),
                    scale,
                ),
                tint,
            ));
        }
        push_mesh_instances(device, queue, &assets, 0, 0, &tree_instances, &mut batches);

        // 1. Hero mossy woodland stump (`tree_stump_01`, ~1.50m wide x 0.57m tall)
        let stump_min_y = assets[1].mesh_min_y[0];
        let stump_instances = vec![
            InstanceRaw::from_matrix(
                grounded_transform(0.0, 0.0, stump_min_y, 0.04, 0.72, 0.015, -0.015, Vec3::splat(1.06)),
                Vec3::new(1.0, 0.99, 0.96),
            ),
            InstanceRaw::from_matrix(
                grounded_transform(4.35, -2.35, stump_min_y, 0.05, 2.65, -0.02, 0.02, Vec3::splat(0.92)),
                Vec3::new(0.92, 0.94, 0.90),
            ),
        ];
        push_mesh_instances(device, queue, &assets, 1, 0, &stump_instances, &mut batches);

        // 2. Six distinct scanned mossy boulders (`rock_moss_set_01`, raw 2.1..3.37m -> scaled to 0.55..1.15m!)
        let rock_mesh_count = assets[2].mesh_primitive_ranges.len();
        let mut rock_groups: Vec<Vec<InstanceRaw>> = vec![Vec::new(); rock_mesh_count];
        let hero_rocks: &[(f32, f32, f32, usize, f32)] = &[
            (2.15, 0.55, 0.34, 0, 0.45),
            (2.75, -0.45, 0.27, 1, 2.15),
            (-2.45, -0.75, 0.33, 2, 1.35),
            (-2.10, 1.35, 0.24, 3, 3.70),
            (1.25, -2.10, 0.31, 4, 5.05),
            (-1.25, -2.25, 0.26, 5, 0.95),
            (3.45, 1.85, 0.38, 0, 4.20),
            (-3.65, 1.65, 0.36, 1, 2.90),
        ];
        for &(x, z, s, mesh_idx, yaw) in hero_rocks {
            let idx = mesh_idx % rock_mesh_count;
            let min_y = assets[2].mesh_min_y[idx];
            rock_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    min_y,
                    0.12 * s,
                    yaw,
                    rng.range(-0.07, 0.07),
                    rng.range(-0.07, 0.07),
                    Vec3::splat(s),
                ),
                Vec3::new(rng.range(0.90, 1.04), rng.range(0.93, 1.05), rng.range(0.88, 1.00)),
            ));
        }
        for i in 0..36 {
            let angle = rng.range(0.0, std::f32::consts::TAU);
            let radius = rng.range(3.3, 15.5);
            let x = angle.cos() * radius;
            let z = angle.sin() * radius - 1.0;
            // Keep hero camera corridor clear
            if (x - 0.3).hypot(z - 4.4) < 2.4 || (x + 1.5).hypot(z - 1.9) < 1.3 {
                continue;
            }
            let idx = i % rock_mesh_count;
            let min_y = assets[2].mesh_min_y[idx];
            let s = rng.range(0.18, 0.42);
            rock_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    min_y,
                    0.14 * s,
                    rng.range(0.0, std::f32::consts::TAU),
                    rng.range(-0.10, 0.10),
                    rng.range(-0.10, 0.10),
                    Vec3::new(s * rng.range(0.9, 1.15), s * rng.range(0.82, 1.08), s * rng.range(0.9, 1.15)),
                ),
                Vec3::new(rng.range(0.84, 1.02), rng.range(0.88, 1.04), rng.range(0.82, 0.98)),
            ));
        }
        for (mesh_idx, group) in rock_groups.iter().enumerate() {
            push_mesh_instances(device, queue, &assets, 2, mesh_idx, group, &mut batches);
        }

        // 3. Four distinct botanical woodland ferns (`fern_02`, 0.55..0.99m wide) clustered around stump, rocks, and trees
        let fern_mesh_count = assets[3].mesh_primitive_ranges.len();
        let mut fern_groups: Vec<Vec<InstanceRaw>> = vec![Vec::new(); fern_mesh_count];
        let hero_ferns: &[(f32, f32, f32, usize)] = &[
            (-0.92, 0.52, 1.02, 0),
            (0.18, 0.88, 0.92, 1),
            (-1.08, -0.35, 1.08, 2),
            (0.96, 0.48, 0.98, 3),
            (1.48, 0.86, 1.12, 0),
            (1.92, -0.18, 1.04, 1),
            (-1.68, 0.65, 1.10, 2),
            (-2.35, -2.15, 1.24, 3),
            (2.55, -2.05, 1.20, 0),
            (-0.35, -1.02, 1.06, 1),
            (0.68, -0.96, 1.02, 2),
            (-0.48, 0.98, 0.88, 3),
            (1.38, -1.42, 1.14, 0),
            (-1.52, -1.32, 1.10, 1),
        ];
        for &(x, z, s, mesh_idx) in hero_ferns {
            let idx = mesh_idx % fern_mesh_count;
            let min_y = assets[3].mesh_min_y[idx];
            fern_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    min_y,
                    0.02,
                    rng.range(0.0, std::f32::consts::TAU),
                    rng.range(-0.06, 0.06),
                    rng.range(-0.06, 0.06),
                    Vec3::splat(s),
                ),
                Vec3::new(rng.range(0.88, 1.08), rng.range(0.94, 1.08), rng.range(0.84, 1.02)),
            ));
        }
        for i in 0..76 {
            let angle = rng.range(0.0, std::f32::consts::TAU);
            let radius = rng.range(2.0, 14.5);
            let x = angle.cos() * radius;
            let z = angle.sin() * radius - 2.0;
            // Keep immediate camera walkway and macro sightline open
            if (x - 0.35).hypot(z - 4.8) < 1.9 || (x + 1.35).hypot(z - 1.65) < 0.85 {
                continue;
            }
            let idx = i % fern_mesh_count;
            let min_y = assets[3].mesh_min_y[idx];
            let s = rng.range(0.82, 1.48);
            fern_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    min_y,
                    0.02,
                    rng.range(0.0, std::f32::consts::TAU),
                    rng.range(-0.08, 0.08),
                    rng.range(-0.08, 0.08),
                    Vec3::splat(s),
                ),
                Vec3::new(rng.range(0.84, 1.08), rng.range(0.90, 1.08), rng.range(0.80, 1.02)),
            ));
        }
        // Break up the distant woodland floor horizon (`z = -9..-19`) with layered understory ferns and shrubs
        for i in 0..32 {
            let x = rng.range(-13.5, 13.5);
            let z = rng.range(-18.5, -8.8);
            let idx = i % fern_mesh_count;
            let min_y = assets[3].mesh_min_y[idx];
            let s = rng.range(1.15, 1.75);
            fern_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    min_y,
                    0.02,
                    rng.range(0.0, std::f32::consts::TAU),
                    rng.range(-0.08, 0.08),
                    rng.range(-0.08, 0.08),
                    Vec3::splat(s),
                ),
                Vec3::new(rng.range(0.76, 0.96), rng.range(0.84, 1.02), rng.range(0.74, 0.92)),
            ));
        }
        for (mesh_idx, group) in fern_groups.iter().enumerate() {
            push_mesh_instances(device, queue, &assets, 3, mesh_idx, group, &mut batches);
        }

        // 4. Woodland understory shrubs (`shrub_01`, lush low hedgerow breaking up the background ridge)
        let shrub_min_y = assets[4].mesh_min_y[0];
        let mut shrub_instances = Vec::new();
        for _ in 0..78 {
            let angle = rng.range(0.0, std::f32::consts::TAU);
            let radius = rng.range(3.5, 18.5);
            let x = angle.cos() * radius;
            let z = angle.sin() * radius - 3.2;
            if (x - 0.35).hypot(z - 5.2) < 2.6 {
                continue;
            }
            let s = rng.range(1.05, 1.95);
            shrub_instances.push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    shrub_min_y,
                    0.04,
                    rng.range(0.0, std::f32::consts::TAU),
                    rng.range(-0.06, 0.06),
                    rng.range(-0.06, 0.06),
                    Vec3::splat(s),
                ),
                Vec3::new(rng.range(0.76, 1.00), rng.range(0.84, 1.02), rng.range(0.72, 0.94)),
            ));
        }
        push_mesh_instances(device, queue, &assets, 4, 0, &shrub_instances, &mut batches);

        // 5. Fallen dry woodland branches (`dry_branches_medium_01`, 0.8..1.3m limbs) on forest floor
        let branch_mesh_count = assets[5].mesh_primitive_ranges.len();
        let mut branch_groups: Vec<Vec<InstanceRaw>> = vec![Vec::new(); branch_mesh_count];
        let hero_branches: &[(f32, f32, f32, usize, f32)] = &[
            (0.95, 1.15, 0.95, 0, 0.65),
            (-1.25, 0.95, 0.88, 1, 2.15),
            (1.75, -1.05, 1.05, 2, 1.15),
        ];
        for &(x, z, s, mesh_idx, yaw) in hero_branches {
            let idx = mesh_idx % branch_mesh_count;
            let min_y = assets[5].mesh_min_y[idx];
            branch_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(x, z, min_y, 0.02, yaw, 0.02, -0.02, Vec3::splat(s)),
                Vec3::new(0.94, 0.92, 0.90),
            ));
        }
        for i in 0..32 {
            let angle = rng.range(0.0, std::f32::consts::TAU);
            let radius = rng.range(1.6, 10.5);
            let x = angle.cos() * radius;
            let z = angle.sin() * radius - 0.8;
            let idx = i % branch_mesh_count;
            let min_y = assets[5].mesh_min_y[idx];
            let s = rng.range(0.75, 1.25);
            branch_groups[idx].push(InstanceRaw::from_matrix(
                grounded_transform(
                    x,
                    z,
                    min_y,
                    0.02,
                    rng.range(0.0, std::f32::consts::TAU),
                    rng.range(-0.05, 0.05),
                    rng.range(-0.05, 0.05),
                    Vec3::splat(s),
                ),
                Vec3::new(rng.range(0.86, 1.02), rng.range(0.86, 1.00), rng.range(0.84, 0.98)),
            ));
        }
        for (mesh_idx, group) in branch_groups.iter().enumerate() {
            push_mesh_instances(device, queue, &assets, 5, mesh_idx, group, &mut batches);
        }

        Ok(Self {
            assets,
            terrain_primitive,
            terrain_material,
            terrain_instance_buffer,
            batches,
        })
    }
}
