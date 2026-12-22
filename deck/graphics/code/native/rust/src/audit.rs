use anyhow::Result;
use image::{ImageBuffer, Rgba};
use std::path::Path;
use std::time::Instant;

use crate::camera::{woodland_presets, InteractiveCamera};
use crate::ibl::IblResources;
use crate::render_graph::RenderGraphTargets;
use crate::renderer_2d::{HudTelemetry, VelloOverlayRenderer};
use crate::renderer_3d::Renderer3d;
use crate::scene::WoodlandScene;
use crate::video::readback_rgba_texture;

#[allow(clippy::too_many_arguments)]
pub fn run_visual_audit(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    renderer_3d: &Renderer3d,
    renderer_2d: &mut VelloOverlayRenderer,
    ibl: &IblResources,
    scene: &WoodlandScene,
    output_directory: &Path,
    width: u32,
    height: u32,
) -> Result<()> {
    std::fs::create_dir_all(output_directory)?;

    let targets = RenderGraphTargets::new(device, width, height);
    let output_texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("audit.output_rgba"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let output_view = output_texture.create_view(&wgpu::TextureViewDescriptor::default());

    let presets = woodland_presets();
    let shots: Vec<(&str, InteractiveCamera, f32, bool)> = vec![
        (
            "01-hero-clearing.png",
            InteractiveCamera::from_preset(&presets[0]),
            0.0,
            true,
        ),
        (
            "02-mossy-stump-ferns.png",
            InteractiveCamera::from_preset(&presets[1]),
            0.8,
            true,
        ),
        (
            "03-canopy-backlit.png",
            InteractiveCamera::from_preset(&presets[2]),
            1.4,
            true,
        ),
        (
            "04-macro-bark-fern.png",
            InteractiveCamera::from_preset(&presets[3]),
            2.0,
            true,
        ),
        (
            "05-moving-sweep-a.png",
            InteractiveCamera::evaluate_cinema_path(0.35),
            2.6,
            true,
        ),
        (
            "06-moving-sweep-b.png",
            InteractiveCamera::evaluate_cinema_path(0.42),
            2.75,
            true,
        ),
        (
            "07-cinema-clean-no-hud.png",
            InteractiveCamera::from_preset(&presets[0]),
            3.2,
            false,
        ),
    ];

    // Warm up Metal shader compilation (frame 0) then measure steady-state GPU time (frame 1)
    let mut last_gpu_ms = 16.6f32;
    for warm_idx in 0..2 {
        let warm_start = Instant::now();
        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("audit.warmup"),
        });
        renderer_3d.encode_frame(
            device,
            queue,
            &mut encoder,
            &targets,
            &output_view,
            ibl,
            scene,
            &shots[0].1,
            0.0,
            false,
        );
        queue.submit(Some(encoder.finish()));
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        if warm_idx == 1 {
            last_gpu_ms = warm_start.elapsed().as_secs_f32() * 1000.0;
        }
    }

    for (filename, camera, time_sec, show_hud) in &shots {
        let frame_start = Instant::now();
        if *show_hud {
            let telemetry = HudTelemetry {
                preset_name: &camera.active_preset_name,
                fps: 1000.0 / last_gpu_ms.max(0.5),
                frame_ms: last_gpu_ms,
                width,
                height,
                yaw_radians: camera.yaw,
            };
            renderer_2d.render(device, queue, &targets.overlay_2d_view, &telemetry)?;
        }

        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("audit.frame_encoder"),
        });
        renderer_3d.encode_frame(
            device,
            queue,
            &mut encoder,
            &targets,
            &output_view,
            ibl,
            scene,
            camera,
            *time_sec,
            *show_hud,
        );
        queue.submit(Some(encoder.finish()));
        let _ = device.poll(wgpu::PollType::wait_indefinitely());
        let gpu_ms = frame_start.elapsed().as_secs_f32() * 1000.0;
        last_gpu_ms = gpu_ms;

        let pixels = readback_rgba_texture(device, queue, &output_texture, width, height)?;
        let image_buf: ImageBuffer<Rgba<u8>, Vec<u8>> =
            ImageBuffer::from_raw(width, height, pixels)
                .ok_or_else(|| anyhow::anyhow!("Invalid RGBA buffer dimensions"))?;
        let out_path = output_directory.join(filename);
        image_buf.save(&out_path)?;
        println!(
            "audit shot {:28} {:6.2} ms -> {}",
            filename,
            gpu_ms,
            out_path.display()
        );
    }

    Ok(())
}
