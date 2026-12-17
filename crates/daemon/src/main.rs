use pastre_protocol::paths;
use pastred::Config;
use std::path::PathBuf;
use tokio::signal::unix::{signal, SignalKind};
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    if std::env::args().any(|a| a == "--version" || a == "-V") {
        println!("pastred {}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_env("PASTRE_LOG").unwrap_or_else(|_| EnvFilter::new("info")))
        .with_writer(std::io::stderr)
        .with_ansi(std::io::IsTerminal::is_terminal(&std::io::stderr()))
        .init();

    let pastre_bin = std::env::var_os("PASTRE_CLI_BIN")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::current_exe()
                .ok()
                .and_then(|exe| exe.parent().map(|dir| dir.join("pastre")))
                .filter(|p| p.is_file())
        })
        .unwrap_or_else(|| PathBuf::from("pastre"));

    let cfg = Config::for_socket(paths::socket_path(), pastre_bin);
    // The per-user daemon (not a test's or a second instance's) takes over from AgentsHub.
    if std::env::var_os("PASTRE_SOCKET").is_none_or(|v| v.is_empty()) {
        pastred::legacy::take_over(&cfg)?;
    }
    pastred::run(cfg, shutdown_signal()).await?;
    if pastred::RESTART.load(std::sync::atomic::Ordering::SeqCst) {
        // An update replaced this binary: run the new one, same arguments.
        use std::os::unix::process::CommandExt;
        let exe = std::env::current_exe()?;
        let exe = PathBuf::from(exe.to_string_lossy().trim_end_matches(" (deleted)").to_string());
        tracing::info!("restarting into {}", exe.display());
        return Err(std::process::Command::new(&exe).args(std::env::args_os().skip(1)).exec().into());
    }
    Ok(())
}

async fn shutdown_signal() {
    let mut term = signal(SignalKind::terminate()).expect("SIGTERM handler");
    let mut int = signal(SignalKind::interrupt()).expect("SIGINT handler");
    tokio::select! {
        _ = term.recv() => {},
        _ = int.recv() => {},
    }
}
