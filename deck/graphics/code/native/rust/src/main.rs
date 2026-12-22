mod assets;
mod audit;
mod camera;
mod ibl;
mod render_graph;
mod renderer_2d;
mod renderer_3d;
mod scene;
mod shasta_dem;
mod video;

use anyhow::{Context, Result};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;
use winit::application::ApplicationHandler;
use winit::dpi::LogicalSize;
use winit::event::{ElementState, MouseButton, MouseScrollDelta, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use winit::keyboard::{KeyCode, PhysicalKey};
use winit::window::{Window, WindowId};

use assets::{woodland_terrain_height, DefaultTextures};
use camera::{woodland_presets, InteractiveCamera};
use ibl::{build_ibl_from_hdri, IblResources};
use render_graph::{FrameBudgetGovernor, RenderGraphTargets};
use renderer_2d::{HudTelemetry, VelloOverlayRenderer};
use renderer_3d::Renderer3d;
use scene::WoodlandScene;

struct CliOptions {
    audit_directory: Option<PathBuf>,
    record_video_path: Option<PathBuf>,
    width: u32,
    height: u32,
    frames_per_second: u32,
    seconds: f32,
    hud_enabled: bool,
    polyhaven_root: PathBuf,
    terrain_pbr_directory: PathBuf,
    shasta_dem_path: PathBuf,
    dark_rock_directory: PathBuf,
    snow_directory: PathBuf,
    crowmark_font_path: PathBuf,
}

fn parse_cli_options() -> CliOptions {
    let mut options = CliOptions {
        audit_directory: None,
        record_video_path: None,
        width: 1600,
        height: 900,
        frames_per_second: 60,
        seconds: 20.0,
        hud_enabled: true,
        polyhaven_root: PathBuf::from("/Users/lancepollard/base/land/asset/polyhaven"),
        terrain_pbr_directory: PathBuf::from(
            "/Volumes/Data/datasets/polyhaven-shasta-natural-2k/forest_ground_04",
        ),
        shasta_dem_path: PathBuf::from(
            "/Users/lancepollard/base/crew/cluesurf/deck/term/deck/tree/case/shasta/code/shasta-dem.term",
        ),
        dark_rock_directory: PathBuf::from(
            "/Volumes/Data/datasets/polyhaven-shasta-natural-2k/dark_rock",
        ),
        snow_directory: PathBuf::from(
            "/Volumes/Data/datasets/polyhaven-nature-textures/snow_02",
        ),
        crowmark_font_path: PathBuf::from(
            "/Users/lancepollard/base/crew/cluesurf/mesh/base/site/public/CrowMark.otf",
        ),
    };

    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--audit" if i + 1 < args.len() => {
                options.audit_directory = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--record-video" if i + 1 < args.len() => {
                options.record_video_path = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--width" if i + 1 < args.len() => {
                options.width = args[i + 1].parse().unwrap_or(1600);
                i += 2;
            }
            "--height" if i + 1 < args.len() => {
                options.height = args[i + 1].parse().unwrap_or(900);
                i += 2;
            }
            "--frames-per-second" if i + 1 < args.len() => {
                options.frames_per_second = args[i + 1].parse().unwrap_or(60);
                i += 2;
            }
            "--seconds" if i + 1 < args.len() => {
                options.seconds = args[i + 1].parse().unwrap_or(5.0);
                i += 2;
            }
            "--no-hud" => {
                options.hud_enabled = false;
                i += 1;
            }
            _ => {
                i += 1;
            }
        }
    }
    options
}

fn create_headless_device() -> Result<(wgpu::Device, wgpu::Queue)> {
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
        apply_limit_buckets: false,
    }))
    .context("Requesting high-performance Metal/Vulkan GPU adapter")?;

    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        label: Some("cluesurf.engine.device"),
        required_features: wgpu::Features::empty(),
        required_limits: wgpu::Limits::default(),
        experimental_features: wgpu::ExperimentalFeatures::disabled(),
        memory_hints: wgpu::MemoryHints::Performance,
        trace: wgpu::Trace::Off,
    }))
    .context("Creating wgpu device")?;
    Ok((device, queue))
}

struct InteractiveApp {
    options: CliOptions,
    window: Option<Arc<Window>>,
    surface: Option<wgpu::Surface<'static>>,
    surface_config: Option<wgpu::SurfaceConfiguration>,
    device: Option<wgpu::Device>,
    queue: Option<wgpu::Queue>,
    targets: Option<RenderGraphTargets>,
    renderer_3d: Option<Renderer3d>,
    renderer_2d: Option<VelloOverlayRenderer>,
    ibl: Option<IblResources>,
    scene: Option<WoodlandScene>,
    camera: InteractiveCamera,
    presets: Vec<camera::CameraPreset>,
    governor: FrameBudgetGovernor,
    dragging: bool,
    last_cursor: Option<(f64, f64)>,
    hud_enabled: bool,
    start_time: Instant,
    last_frame_time: Instant,
}

impl InteractiveApp {
    fn new(options: CliOptions) -> Self {
        let presets = woodland_presets();
        let camera = InteractiveCamera::from_preset(&presets[0]);
        let now = Instant::now();
        Self {
            hud_enabled: options.hud_enabled,
            options,
            window: None,
            surface: None,
            surface_config: None,
            device: None,
            queue: None,
            targets: None,
            renderer_3d: None,
            renderer_2d: None,
            ibl: None,
            scene: None,
            camera,
            presets,
            governor: FrameBudgetGovernor::new(),
            dragging: false,
            last_cursor: None,
            start_time: now,
            last_frame_time: now,
        }
    }

    fn init_gpu(&mut self, window: Arc<Window>) -> Result<()> {
        let size = window.inner_size();
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
        let surface = instance.create_surface(window.clone())?;
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: Some(&surface),
            force_fallback_adapter: false,
            apply_limit_buckets: false,
        }))
        .context("Requesting window-compatible GPU adapter")?;

        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("cluesurf.engine.window_device"),
            required_features: wgpu::Features::empty(),
            required_limits: wgpu::Limits::default(),
            experimental_features: wgpu::ExperimentalFeatures::disabled(),
            memory_hints: wgpu::MemoryHints::Performance,
            trace: wgpu::Trace::Off,
        }))?;

        let caps = surface.get_capabilities(&adapter);
        // Use non-sRGB swapchain format because our AgX composite outputs exact sRGB + Vello sRGB overlay
        let format = caps
            .formats
            .iter()
            .copied()
            .find(|f| {
                matches!(
                    f,
                    wgpu::TextureFormat::Bgra8Unorm | wgpu::TextureFormat::Rgba8Unorm
                )
            })
            .unwrap_or(caps.formats[0]);

        let surface_config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format,
            color_space: wgpu::SurfaceColorSpace::Auto,
            width: size.width.max(1),
            height: size.height.max(1),
            present_mode: wgpu::PresentMode::Fifo,
            alpha_mode: caps.alpha_modes[0],
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        };
        surface.configure(&device, &surface_config);

        let targets = RenderGraphTargets::new(&device, surface_config.width, surface_config.height);
        let renderer_3d = Renderer3d::new(&device, format);
        let renderer_2d = VelloOverlayRenderer::new(&device, &self.options.crowmark_font_path)?;
        let defaults = DefaultTextures::new(&device, &queue);
        let hdri_path = self
            .options
            .polyhaven_root
            .join("hdris/drakensberg_solitary_mountain_puresky_2k.hdr");
        let ibl = build_ibl_from_hdri(&device, &queue, &hdri_path)?;
        let scene = WoodlandScene::load(
            &device,
            &queue,
            &renderer_3d.material_bgl,
            &defaults,
            &self.options.polyhaven_root,
            &self.options.terrain_pbr_directory,
            &self.options.shasta_dem_path,
            &self.options.dark_rock_directory,
            &self.options.snow_directory,
        )?;

        self.window = Some(window.clone());
        self.surface = Some(surface);
        self.surface_config = Some(surface_config);
        self.device = Some(device);
        self.queue = Some(queue);
        self.targets = Some(targets);
        self.renderer_3d = Some(renderer_3d);
        self.renderer_2d = Some(renderer_2d);
        self.ibl = Some(ibl);
        self.scene = Some(scene);
        println!(
            "Native Metal window ready: {}x{} ({:?})",
            size.width, size.height, format
        );
        window.request_redraw();
        Ok(())
    }
}

impl ApplicationHandler for InteractiveApp {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.window.is_none() {
            let attrs = Window::default_attributes()
                .with_title("ClueSurf Unified Graphics Engine (Term -> Slang -> wgpu + Vello)")
                .with_inner_size(LogicalSize::new(1280.0, 720.0));
            let window = Arc::new(
                event_loop
                    .create_window(attrs)
                    .expect("Create native Metal window"),
            );
            self.init_gpu(window).expect("Initialize GPU engine");
        } else if let Some(ref window) = self.window {
            window.request_redraw();
        }
    }

    fn about_to_wait(&mut self, _event_loop: &ActiveEventLoop) {
        if let Some(ref window) = self.window {
            window.request_redraw();
        }
    }

    fn window_event(&mut self, event_loop: &ActiveEventLoop, _id: WindowId, event: WindowEvent) {
        match event {
            WindowEvent::CloseRequested => event_loop.exit(),
            WindowEvent::Resized(new_size) => {
                if let (Some(surface), Some(cfg), Some(device)) = (
                    self.surface.as_ref(),
                    self.surface_config.as_mut(),
                    self.device.as_ref(),
                ) {
                    if new_size.width > 0 && new_size.height > 0 {
                        cfg.width = new_size.width;
                        cfg.height = new_size.height;
                        surface.configure(device, cfg);
                        self.targets = Some(RenderGraphTargets::new(device, cfg.width, cfg.height));
                    }
                }
            }
            WindowEvent::MouseInput { state, button, .. } => {
                if button == MouseButton::Left {
                    self.dragging = state == ElementState::Pressed;
                    if !self.dragging {
                        self.last_cursor = None;
                    }
                }
            }
            WindowEvent::CursorMoved { position, .. } => {
                if self.dragging {
                    if let Some((lx, ly)) = self.last_cursor {
                        self.camera
                            .rotate((position.x - lx) as f32, (position.y - ly) as f32);
                    }
                    self.last_cursor = Some((position.x, position.y));
                }
            }
            WindowEvent::MouseWheel { delta, .. } => {
                let scroll = match delta {
                    MouseScrollDelta::LineDelta(_, y) => y,
                    MouseScrollDelta::PixelDelta(p) => (p.y as f32) * 0.04,
                };
                self.camera.zoom(scroll);
            }
            WindowEvent::KeyboardInput { event, .. } => {
                let pressed = event.state == ElementState::Pressed;
                if let PhysicalKey::Code(code) = event.physical_key {
                    match code {
                        KeyCode::Escape if pressed => event_loop.exit(),
                        KeyCode::KeyW | KeyCode::ArrowUp => self.camera.move_forward = pressed,
                        KeyCode::KeyS | KeyCode::ArrowDown => self.camera.move_backward = pressed,
                        KeyCode::KeyA | KeyCode::ArrowLeft => self.camera.move_left = pressed,
                        KeyCode::KeyD | KeyCode::ArrowRight => self.camera.move_right = pressed,
                        KeyCode::KeyE => self.camera.move_up = pressed,
                        KeyCode::KeyQ => self.camera.move_down = pressed,
                        KeyCode::ShiftLeft | KeyCode::ShiftRight => self.camera.sprint = pressed,
                        KeyCode::KeyH if pressed => self.hud_enabled = !self.hud_enabled,
                        KeyCode::Digit1 if pressed => self.camera.apply_preset(&self.presets[0]),
                        KeyCode::Digit2 if pressed => self.camera.apply_preset(&self.presets[1]),
                        KeyCode::Digit3 if pressed => self.camera.apply_preset(&self.presets[2]),
                        KeyCode::Digit4 if pressed => self.camera.apply_preset(&self.presets[3]),
                        KeyCode::Digit5 if pressed => self.camera.apply_preset(&self.presets[4]),
                        KeyCode::Digit6 if pressed => self.camera.apply_preset(&self.presets[5]),
                        _ => {}
                    }
                }
            }
            WindowEvent::RedrawRequested => {
                let now = Instant::now();
                let dt = (now - self.last_frame_time).as_secs_f32().clamp(0.001, 0.1);
                self.last_frame_time = now;
                self.governor.record_frame_seconds(dt);
                self.camera.step_keyboard(dt, woodland_terrain_height);

                if let (
                    Some(surface),
                    Some(device),
                    Some(queue),
                    Some(targets),
                    Some(renderer_3d),
                    Some(renderer_2d),
                    Some(ibl),
                    Some(scene),
                ) = (
                    self.surface.as_ref(),
                    self.device.as_ref(),
                    self.queue.as_ref(),
                    self.targets.as_ref(),
                    self.renderer_3d.as_ref(),
                    self.renderer_2d.as_mut(),
                    self.ibl.as_ref(),
                    self.scene.as_ref(),
                ) {
                    let frame = match surface.get_current_texture() {
                        wgpu::CurrentSurfaceTexture::Success(tex)
                        | wgpu::CurrentSurfaceTexture::Suboptimal(tex) => tex,
                        wgpu::CurrentSurfaceTexture::Outdated
                        | wgpu::CurrentSurfaceTexture::Lost => {
                            if let Some(cfg) = self.surface_config.as_ref() {
                                surface.configure(device, cfg);
                            }
                            return;
                        }
                        _ => return,
                    };
                    let view = frame
                        .texture
                        .create_view(&wgpu::TextureViewDescriptor::default());

                    if self.hud_enabled {
                        let telemetry = HudTelemetry {
                            preset_name: &self.camera.active_preset_name,
                            fps: self.governor.smoothed_fps(),
                            frame_ms: self.governor.smoothed_frame_ms(),
                            width: targets.width,
                            height: targets.height,
                            yaw_radians: self.camera.yaw,
                        };
                        let _ = renderer_2d.render(
                            device,
                            queue,
                            &targets.overlay_2d_view,
                            &telemetry,
                        );
                    }

                    let mut encoder =
                        device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
                            label: Some("interactive.frame_encoder"),
                        });
                    renderer_3d.encode_frame(
                        device,
                        queue,
                        &mut encoder,
                        targets,
                        &view,
                        ibl,
                        scene,
                        &self.camera,
                        self.start_time.elapsed().as_secs_f32(),
                        self.hud_enabled,
                    );
                    queue.submit(Some(encoder.finish()));
                    queue.present(frame);
                }

                if let Some(ref window) = self.window {
                    window.request_redraw();
                }
            }
            _ => {}
        }
    }
}

fn main() -> Result<()> {
    let options = parse_cli_options();

    if options.audit_directory.is_some() || options.record_video_path.is_some() {
        let (device, queue) = create_headless_device()?;
        let renderer_3d = Renderer3d::new(&device, wgpu::TextureFormat::Rgba8Unorm);
        let mut renderer_2d = VelloOverlayRenderer::new(&device, &options.crowmark_font_path)?;
        let defaults = DefaultTextures::new(&device, &queue);
        let hdri_path = options
            .polyhaven_root
            .join("hdris/drakensberg_solitary_mountain_puresky_2k.hdr");
        let ibl = build_ibl_from_hdri(&device, &queue, &hdri_path)?;
        let scene = WoodlandScene::load(
            &device,
            &queue,
            &renderer_3d.material_bgl,
            &defaults,
            &options.polyhaven_root,
            &options.terrain_pbr_directory,
            &options.shasta_dem_path,
            &options.dark_rock_directory,
            &options.snow_directory,
        )?;

        if let Some(ref audit_dir) = options.audit_directory {
            audit::run_visual_audit(
                &device,
                &queue,
                &renderer_3d,
                &mut renderer_2d,
                &ibl,
                &scene,
                audit_dir,
                options.width,
                options.height,
            )?;
        }

        if let Some(ref video_path) = options.record_video_path {
            video::record_cinema_video(
                &device,
                &queue,
                &renderer_3d,
                &mut renderer_2d,
                &ibl,
                &scene,
                video_path,
                options.width,
                options.height,
                options.frames_per_second,
                options.seconds,
                options.hud_enabled,
            )?;
        }
        return Ok(());
    }

    let event_loop = EventLoop::new()?;
    event_loop.set_control_flow(ControlFlow::Poll);
    let mut app = InteractiveApp::new(options);
    event_loop.run_app(&mut app)?;
    Ok(())
}
