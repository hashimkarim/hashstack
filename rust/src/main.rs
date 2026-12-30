//! hashstack — a curated agent stack you can keep or customize: the command
//! line as one program (specs/rust-cli/README.md).

mod actions;
mod agents;
mod apply;
mod apps;
mod changes;
mod cli;
mod deploy;
mod routes;
mod describe;
mod disable;
mod fetch;
mod folder_agent;
mod folder_copies;
mod folders;
mod fs;
mod health;
mod hook;
mod hook_install;
mod install_record;
mod installer;
mod inventory;
mod js;
mod json;
mod live;
mod lock;
mod manifest;
mod needs;
mod pat;
mod path;
mod plan;
mod plugins;
mod profiles;
mod readers;
mod run;
mod runners;
mod say;
mod selection;
mod shipped;
mod skills_cli;
mod stack_config;
mod stack_state;
mod steps;
mod store;
mod sync;
mod types;
mod ui;
mod update_check;
mod upstream;
mod words;

fn main() {
    let args: Vec<String> = std::env::args_os().skip(1).map(|a| a.to_string_lossy().into_owned()).collect();
    std::process::exit(cli::main(&args));
}
