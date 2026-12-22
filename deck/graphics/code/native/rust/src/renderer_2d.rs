use anyhow::Result;
use peniko::kurbo::{Affine, Circle, Line, Point, Rect, RoundedRect, Stroke};
use peniko::{Blob, Color, Fill, FontData};
use skrifa::raw::FileRef;
use skrifa::MetadataProvider;
use std::num::NonZeroUsize;
use std::path::Path;
use std::sync::Arc;
use vello::{AaConfig, AaSupport, Glyph, RenderParams, Renderer, RendererOptions, Scene};

pub struct HudTelemetry<'a> {
    pub preset_name: &'a str,
    pub fps: f32,
    pub frame_ms: f32,
    pub width: u32,
    pub height: u32,
    pub yaw_radians: f32,
}

/// GPU Compute 2D Vector + CrowMark Typography overlay powered by Vello 0.12
/// sharing the exact same `wgpu::Device` and `wgpu::Queue` as the 3D engine.
pub struct VelloOverlayRenderer {
    renderer: Renderer,
    scene: Scene,
    font_data: Option<FontData>,
}

impl VelloOverlayRenderer {
    pub fn new(device: &wgpu::Device, crowmark_font_path: &Path) -> Result<Self> {
        let renderer = Renderer::new(
            device,
            RendererOptions {
                use_cpu: false,
                antialiasing_support: AaSupport::area_only(),
                num_init_threads: NonZeroUsize::new(1),
                pipeline_cache: None,
            },
        )
        .map_err(|error| anyhow::anyhow!("Initialize Vello 2D renderer: {error}"))?;

        let font_data = std::fs::read(crowmark_font_path)
            .ok()
            .map(|bytes| FontData::new(Blob::new(Arc::new(bytes)), 0));

        Ok(Self {
            renderer,
            scene: Scene::new(),
            font_data,
        })
    }

    fn draw_text_line(
        &mut self,
        text: &str,
        x: f64,
        baseline_y: f64,
        font_size: f32,
        color: Color,
    ) {
        let Some(ref font) = self.font_data else {
            return;
        };
        let Ok(file_ref) = FileRef::new(font.data.as_ref()) else {
            return;
        };
        let font_ref = match file_ref {
            FileRef::Font(f) => f,
            FileRef::Collection(c) => match c.get(font.index) {
                Ok(f) => f,
                Err(_) => return,
            },
        };

        let charmap = font_ref.charmap();
        let glyph_metrics = font_ref.glyph_metrics(
            skrifa::instance::Size::new(font_size),
            skrifa::instance::LocationRef::default(),
        );

        let mut cursor_x = x as f32;
        let mut glyphs = Vec::with_capacity(text.len());
        for ch in text.chars() {
            let gid = charmap.map(ch).unwrap_or_default();
            let advance = glyph_metrics.advance_width(gid).unwrap_or(font_size * 0.5);
            glyphs.push(Glyph {
                id: gid.to_u32(),
                x: cursor_x,
                y: baseline_y as f32,
            });
            cursor_x += advance;
        }

        self.scene
            .draw_glyphs(font)
            .font_size(font_size)
            .brush(color)
            .draw(Fill::NonZero, glyphs.into_iter());
    }

    pub fn render(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        target_view: &wgpu::TextureView,
        telemetry: &HudTelemetry<'_>,
    ) -> Result<()> {
        self.scene.reset();

        let w = telemetry.width as f64;
        let h = telemetry.height as f64;

        // Top-left dark-instrument glassmorphic telemetry pill (ClueSurf zinc palette)
        let top_pill = RoundedRect::from_rect(Rect::new(18.0, 16.0, 560.0, 74.0), 12.0);
        self.scene.fill(
            Fill::NonZero,
            Affine::IDENTITY,
            Color::from_rgba8(14, 15, 18, 198),
            None,
            &top_pill,
        );
        self.scene.stroke(
            &Stroke::new(1.0),
            Affine::IDENTITY,
            Color::from_rgba8(244, 244, 248, 34),
            None,
            &top_pill,
        );

        // Subtle emerald live indicator dot (GPU vector circle)
        self.scene.fill(
            Fill::NonZero,
            Affine::IDENTITY,
            Color::from_rgba8(52, 211, 153, 245),
            None,
            &Circle::new((36.0, 36.0), 4.5),
        );

        let title = format!("ClueSurf Engine  ·  {}", telemetry.preset_name);
        self.draw_text_line(
            &title,
            50.0,
            41.0,
            15.5,
            Color::from_rgba8(248, 250, 252, 245),
        );

        let stats = format!(
            "{:.0} FPS ({:.1} ms)  ·  {}x{}  ·  Term -> Slang -> wgpu + Vello",
            telemetry.fps, telemetry.frame_ms, telemetry.width, telemetry.height
        );
        self.draw_text_line(
            &stats,
            50.0,
            61.0,
            12.0,
            Color::from_rgba8(180, 188, 198, 225),
        );

        // Top-right crisp vector compass rose (pure Vello GPU bezier/stroke 2D proof)
        let cx = w - 48.0;
        let cy = 46.0;
        self.scene.fill(
            Fill::NonZero,
            Affine::IDENTITY,
            Color::from_rgba8(14, 15, 18, 185),
            None,
            &Circle::new((cx, cy), 24.0),
        );
        self.scene.stroke(
            &Stroke::new(1.2),
            Affine::IDENTITY,
            Color::from_rgba8(244, 244, 248, 42),
            None,
            &Circle::new((cx, cy), 24.0),
        );
        let north_angle = -(telemetry.yaw_radians as f64) - std::f64::consts::FRAC_PI_2;
        let nx = cx + north_angle.cos() * 14.0;
        let ny = cy + north_angle.sin() * 14.0;
        let sx = cx - north_angle.cos() * 10.0;
        let sy = cy - north_angle.sin() * 10.0;
        self.scene.stroke(
            &Stroke::new(2.2),
            Affine::IDENTITY,
            Color::from_rgba8(52, 211, 153, 245),
            None,
            &Line::new(Point::new(cx, cy), Point::new(nx, ny)),
        );
        self.scene.stroke(
            &Stroke::new(1.5),
            Affine::IDENTITY,
            Color::from_rgba8(161, 161, 170, 180),
            None,
            &Line::new(Point::new(cx, cy), Point::new(sx, sy)),
        );
        self.scene.fill(
            Fill::NonZero,
            Affine::IDENTITY,
            Color::from_rgba8(248, 250, 252, 245),
            None,
            &Circle::new((cx, cy), 2.4),
        );

        // Bottom-left compact interactive control hint bar
        let hint_rect = RoundedRect::from_rect(Rect::new(18.0, h - 44.0, 505.0, h - 16.0), 9.0);
        self.scene.fill(
            Fill::NonZero,
            Affine::IDENTITY,
            Color::from_rgba8(14, 15, 18, 178),
            None,
            &hint_rect,
        );
        self.draw_text_line(
            "WASD Walk  ·  Drag Look  ·  Scroll Zoom  ·  1-6 Views  ·  H HUD",
            32.0,
            h - 26.0,
            11.5,
            Color::from_rgba8(212, 216, 224, 220),
        );

        self.renderer
            .render_to_texture(
                device,
                queue,
                &self.scene,
                target_view,
                &RenderParams {
                    base_color: Color::TRANSPARENT,
                    width: telemetry.width,
                    height: telemetry.height,
                    antialiasing_method: AaConfig::Area,
                },
            )
            .map_err(|error| anyhow::anyhow!("Vello render_to_texture failed: {error}"))?;

        Ok(())
    }
}
