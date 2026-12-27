// Terminals that switch accounts point Claude Code and Codex at another folder
// with these variables. A suite sets HOME to a temporary folder, and an
// inherited variable would lead its hook installs to the developer's own files.
delete process.env.CLAUDE_CONFIG_DIR;
delete process.env.CODEX_HOME;
