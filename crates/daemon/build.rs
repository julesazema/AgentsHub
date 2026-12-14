// The web UI (apps/desktop/dist) is built into release binaries (see remote.rs):
// rebuild when it changes, so a new `npm run build` is never left out.
fn main() {
    println!("cargo:rerun-if-changed=../../apps/desktop/dist");
    println!("cargo:rerun-if-changed=build.rs");
}
