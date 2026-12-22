use glam::{Mat4, Vec3};

#[derive(Clone, Debug)]
pub struct CameraPreset {
    pub name: &'static str,
    pub position: Vec3,
    pub target: Vec3,
    pub fov_degrees: f32,
}

pub fn woodland_presets() -> Vec<CameraPreset> {
    vec![
        CameraPreset {
            name: "Woodland Clearing",
            position: Vec3::new(0.35, 1.52, 5.35),
            target: Vec3::new(0.0, 1.02, -1.2),
            fov_degrees: 44.0,
        },
        CameraPreset {
            name: "Mossy Stump and Ferns",
            position: Vec3::new(-1.62, 0.96, 1.92),
            target: Vec3::new(0.05, 0.36, -0.02),
            fov_degrees: 42.0,
        },
        CameraPreset {
            name: "Sunlit Canopy Backlit",
            position: Vec3::new(1.35, 1.28, 2.35),
            target: Vec3::new(-1.45, 3.35, -2.55),
            fov_degrees: 48.0,
        },
        CameraPreset {
            name: "Botanical Macro",
            position: Vec3::new(-0.94, 0.64, 1.08),
            target: Vec3::new(-0.08, 0.30, 0.08),
            fov_degrees: 36.0,
        },
        CameraPreset {
            name: "Mossy Boulders Trail",
            position: Vec3::new(3.15, 1.24, 3.35),
            target: Vec3::new(-0.25, 0.72, -0.35),
            fov_degrees: 45.0,
        },
        CameraPreset {
            name: "Woodland Overview",
            position: Vec3::new(5.6, 3.5, 7.1),
            target: Vec3::new(0.0, 1.05, -0.8),
            fov_degrees: 46.0,
        },
    ]
}

#[derive(Clone, Debug)]
pub struct InteractiveCamera {
    pub position: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub fov_degrees: f32,
    pub near: f32,
    pub far: f32,
    pub active_preset_name: String,
    pub move_forward: bool,
    pub move_backward: bool,
    pub move_left: bool,
    pub move_right: bool,
    pub move_up: bool,
    pub move_down: bool,
    pub sprint: bool,
}

impl InteractiveCamera {
    pub fn from_preset(preset: &CameraPreset) -> Self {
        let mut camera = Self {
            position: preset.position,
            yaw: 0.0,
            pitch: 0.0,
            fov_degrees: preset.fov_degrees,
            near: 0.05,
            far: 220.0,
            active_preset_name: preset.name.to_string(),
            move_forward: false,
            move_backward: false,
            move_left: false,
            move_right: false,
            move_up: false,
            move_down: false,
            sprint: false,
        };
        camera.look_at(preset.target);
        camera
    }

    pub fn look_at(&mut self, target: Vec3) {
        let dir = (target - self.position).normalize_or_zero();
        if dir.length_squared() > 1e-6 {
            self.yaw = dir.z.atan2(dir.x);
            self.pitch = dir.y.clamp(-0.99, 0.99).asin();
        }
    }

    pub fn apply_preset(&mut self, preset: &CameraPreset) {
        self.position = preset.position;
        self.fov_degrees = preset.fov_degrees;
        self.active_preset_name = preset.name.to_string();
        self.look_at(preset.target);
    }

    pub fn forward(&self) -> Vec3 {
        let cos_pitch = self.pitch.cos();
        Vec3::new(
            self.yaw.cos() * cos_pitch,
            self.pitch.sin(),
            self.yaw.sin() * cos_pitch,
        )
        .normalize()
    }

    pub fn right(&self) -> Vec3 {
        self.forward().cross(Vec3::Y).normalize_or_zero()
    }

    pub fn rotate(&mut self, delta_x: f32, delta_y: f32) {
        let sensitivity = 0.0038;
        self.yaw += delta_x * sensitivity;
        self.pitch = (self.pitch - delta_y * sensitivity).clamp(-1.42, 1.42);
    }

    pub fn zoom(&mut self, scroll_delta: f32) {
        let step = scroll_delta * 0.45;
        self.position += self.forward() * step;
    }

    pub fn step_keyboard(&mut self, delta_seconds: f32, terrain_height_at: impl Fn(f32, f32) -> f32) {
        let mut direction = Vec3::ZERO;
        let forward = self.forward();
        let right = self.right();

        if self.move_forward {
            direction += forward;
        }
        if self.move_backward {
            direction -= forward;
        }
        if self.move_right {
            direction += right;
        }
        if self.move_left {
            direction -= right;
        }
        if self.move_up {
            direction += Vec3::Y;
        }
        if self.move_down {
            direction -= Vec3::Y;
        }

        if direction.length_squared() > 1e-6 {
            let speed = if self.sprint { 6.5 } else { 2.6 };
            self.position += direction.normalize() * speed * delta_seconds;
            let min_height = terrain_height_at(self.position.x, self.position.z) + 0.14;
            if self.position.y < min_height {
                self.position.y = min_height;
            }
        }
    }

    pub fn view_matrix(&self) -> Mat4 {
        Mat4::look_at_rh(self.position, self.position + self.forward(), Vec3::Y)
    }

    pub fn projection_matrix(&self, aspect: f32) -> Mat4 {
        Mat4::perspective_rh(
            self.fov_degrees.to_radians(),
            aspect.max(0.1),
            self.near,
            self.far,
        )
    }

    pub fn view_projection(&self, aspect: f32) -> Mat4 {
        self.projection_matrix(aspect) * self.view_matrix()
    }

    /// Smooth cinematic orbit and glide trajectory for deterministic video recording.
    pub fn evaluate_cinema_path(t_normalized: f32) -> Self {
        let t = t_normalized.clamp(0.0, 1.0);
        // Smooth S-curve easing along unobstructed sunlit clearing arc
        let ease = t * t * (3.0 - 2.0 * t);
        let angle = -0.42 + ease * 0.96;
        let radius = 5.15 - (ease * std::f32::consts::PI).sin() * 1.65;
        let elevation = 1.52 - (ease * std::f32::consts::PI).sin() * 0.36;
        let position = Vec3::new(angle.sin() * radius, elevation, angle.cos() * radius + 0.15);
        let target = Vec3::new(
            -0.15 + ease * 0.28,
            0.78 + (ease * std::f32::consts::PI).sin() * 0.25,
            -0.35,
        );
        let preset = CameraPreset {
            name: "Cinema Glide",
            position,
            target,
            fov_degrees: 44.0,
        };
        Self::from_preset(&preset)
    }
}
