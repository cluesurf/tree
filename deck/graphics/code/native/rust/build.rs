use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn locate_slangc() -> PathBuf {
    if let Ok(explicit) = env::var("SLANGC") {
        let candidate = PathBuf::from(explicit);
        if candidate.is_file() {
            return candidate;
        }
    }
    if let Ok(home) = env::var("HOME") {
        let local_candidate = PathBuf::from(home).join(".local/slang/bin/slangc");
        if local_candidate.is_file() {
            return local_candidate;
        }
    }
    PathBuf::from("slangc")
}

fn emit_slang_from_pure_term(graphics_deck_root: &Path, slang_out_directory: &Path) {
    fs::create_dir_all(slang_out_directory).expect("Create generated slang directory");

    let term_cli = graphics_deck_root
        .join("../../../term/host/line.js")
        .canonicalize()
        .expect("Locate repo Term 4.0 compiler host/line.js");

    let output = Command::new("node")
        .arg(&term_cli)
        .arg("run")
        .arg("code/shader/engine/emit.term")
        .current_dir(graphics_deck_root)
        .env("SHADER_OUTPUT_DIRECTORY", slang_out_directory)
        .output()
        .expect("Execute pure-Term shader emitter emit.term");

    if !output.status.success() {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        panic!("Pure-Term shader emission failed:\n{stdout}\n{stderr}");
    }
}

fn compile_slang_to_wgsl(
    slangc: &Path,
    slang_directory: &Path,
    output_directory: &Path,
    stem: &str,
) {
    let source_path = slang_directory.join(format!("{stem}.slang"));
    let output_path = output_directory.join(format!("{stem}.wgsl"));

    let output = Command::new(slangc)
        .arg(&source_path)
        .arg("-I")
        .arg(slang_directory)
        .arg("-target")
        .arg("wgsl")
        .arg("-matrix-layout-column-major")
        .arg("-o")
        .arg(&output_path)
        .output()
        .unwrap_or_else(|error| {
            panic!(
                "Failed to execute Khronos slangc at {}: {error}",
                slangc.display()
            )
        });

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        panic!(
            "Khronos slangc failed compiling Term-generated {}:\n{}\n{}",
            source_path.display(),
            stdout,
            stderr
        );
    }
}

fn main() {
    let manifest_directory = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let graphics_deck_root = manifest_directory
        .join("../../..")
        .canonicalize()
        .expect("Resolve deck/graphics root");
    let output_directory = PathBuf::from(env::var("OUT_DIR").unwrap());
    let slang_directory = output_directory.join("generated-slang");
    let slangc = locate_slangc();

    println!("cargo:rerun-if-env-changed=SLANGC");
    for file in [
        "ast.term",
        "common.term",
        "openpbr.term",
        "shadows.term",
        "ibl-bake.term",
        "sky.term",
        "scene.term",
        "composite.term",
        "emit.term",
    ] {
        let watched = graphics_deck_root
            .join("code/shader/engine")
            .join(file);
        println!("cargo:rerun-if-changed={}", watched.display());
    }

    emit_slang_from_pure_term(&graphics_deck_root, &slang_directory);

    for stem in ["ibl_bake", "sky", "scene", "composite"] {
        compile_slang_to_wgsl(&slangc, &slang_directory, &output_directory, stem);
    }
}
