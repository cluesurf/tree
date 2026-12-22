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
            name: "Mount Shasta Vista",
            position: Vec3::new(-0.85, 2.15, 9.2),
            target: Vec3::new(3.2, 14.5, -110.0),
            fov_degrees: 46.0,
        },
        CameraPreset {
            name: "Alpine Aerial Overview",
            position: Vec3::new(-4.5, 11.8, 22.5),
            target: Vec3::new(7.0, 19.5, -135.0),
            fov_degrees: 48.0,
        },
        CameraPreset {
            name: "Snowmelt Creek and Log",
            position: Vec3::new(2.15, 1.38, 4.45),
            target: Vec3::new(4.15, 0.35, -3.5),
            fov_degrees: 44.0,
        },
        CameraPreset {
            name: "Pine and Fern Glade",
            position: Vec3::new(-2.15, 1.15, 2.65),
            target: Vec3::new(-0.15, 0.42, -0.15),
            fov_degrees: 42.0,
        },
        CameraPreset {
            name: "Botanical Macro",
            position: Vec3::new(-1.12, 0.56, 1.14),
            target: Vec3::new(-0.28, 0.34, 0.32),
            fov_degrees: 35.0,
        },
        CameraPreset {
            name: "Cascade Conifer Canopy",
            position: Vec3::new(-2.4, 1.4, 3.2),
            target: Vec3::new(-5.8, 12.5, -8.5),
            fov_degrees: 50.0,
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
            near: 0.03,
            far: 2600.0,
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

    /// Continuous 20-second multiscale-to-macro Mount Shasta spline flight:
    /// Cascade aerial vista (4,312m summit) -> towering conifers & snowmelt creek ->
    /// sunlit fern/bunchgrass clearing -> 35 cm botanical macro (pine needles, moss, stump, flowers).
    pub fn evaluate_cinema_path(t_normalized: f32) -> Self {
        let t = t_normalized.clamp(0.0, 1.0);

        struct Keyframe {
            t: f32,
            pos: Vec3,
            target: Vec3,
            fov: f32,
        }

        let keys = [
            Keyframe {
                t: 0.00,
                pos: Vec3::new(-4.5, 11.8, 22.5),
                target: Vec3::new(7.5, 19.5, -135.0),
                fov: 48.0,
            },
            Keyframe {
                t: 0.24,
                pos: Vec3::new(0.8, 5.4, 13.5),
                target: Vec3::new(4.2, 10.5, -80.0),
                fov: 46.0,
            },
            Keyframe {
                t: 0.50,
                pos: Vec3::new(2.35, 2.15, 6.4),
                target: Vec3::new(2.2, 1.15, -8.0),
                fov: 44.0,
            },
            Keyframe {
                t: 0.74,
                pos: Vec3::new(-1.85, 1.25, 2.75),
                target: Vec3::new(-0.18, 0.45, 0.05),
                fov: 41.0,
            },
            Keyframe {
                t: 0.90,
                pos: Vec3::new(-1.18, 0.62, 1.24),
                target: Vec3::new(-0.28, 0.36, 0.34),
                fov: 36.0,
            },
            Keyframe {
                t: 1.00,
                pos: Vec3::new(-0.96, 0.48, 0.96),
                target: Vec3::new(-0.34, 0.35, 0.42),
                fov: 33.0,
            },
        ];

        let mut seg = 0usize;
        while seg + 1 < keys.len() - 1 && t > keys[seg + 1].t {
            seg += 1;
        }
        let k0 = &keys[seg.saturating_sub(1)];
        let k1 = &keys[seg];
        let k2 = &keys[(seg + 1).min(keys.len() - 1)];
        let k3 = &keys[(seg + 2).min(keys.len() - 1)];

        let span = (k2.t - k1.t).max(1e-4);
        let u = ((t - k1.t) / span).clamp(0.0, 1.0);
        let u2 = u * u;
        let u3 = u2 * u;

        let catmull = |p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3| -> Vec3 {
            0.5 * ((2.0 * p1)
                + (-p0 + p2) * u
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * u2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * u3)
        };
        let catmull_f = |p0: f32, p1: f32, p2: f32, p3: f32| -> f32 {
            0.5 * ((2.0 * p1)
                + (-p0 + p2) * u
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * u2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * u3)
        };

        let position = catmull(k0.pos, k1.pos, k2.pos, k3.pos);
        let target = catmull(k0.target, k1.target, k2.target, k3.target);
        let fov_degrees = catmull_f(k0.fov, k1.fov, k2.fov, k3.fov).clamp(30.0, 52.0);

        let stage_name = if t < 0.25 {
            "Mount Shasta Aerial Vista"
        } else if t < 0.52 {
            "Cascade Conifer Valley"
        } else if t < 0.78 {
            "Snowmelt Creek and Glade"
        } else {
            "Botanical Macro Study"
        };

        let preset = CameraPreset {
            name: stage_name,
            position,
            target,
            fov_degrees,
        };
        Self::from_preset(&preset)
    }
}
