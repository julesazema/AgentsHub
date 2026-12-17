//! `cargo run --example arch_package -- <in.deb> <out.pkg.tar.gz>`: the package the
//! helper would install, for trying it by hand.
fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let deb = pastre_install_update::read_deb(&std::fs::read(&args[0])?)?;
    let pkgbuild = include_str!("../../../packaging/arch/PKGBUILD");
    std::fs::write(&args[1], pastre_install_update::arch_package(&deb, pkgbuild, 0)?)?;
    Ok(())
}
