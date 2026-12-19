//! # bg-cli
//!
//! Placeholder CLI. Argument parsing is wired via clap so real subcommands
//! can be added later without restructuring; no commands are implemented yet.
#![forbid(unsafe_code)]

use clap::Parser;

#[derive(Parser)]
#[command(
    name = "bg-cli",
    version,
    about = "Backgammon CLI placeholder — no commands implemented yet."
)]
struct Cli {}

fn main() {
    let _cli = Cli::parse();
    println!("bg-cli: placeholder binary. No commands are implemented yet.");
}
