# Install: article-pipeline

1. Install Node.js 18 or newer (nodejs.org, LTS). Check: `node --version`.
2. Unzip this folder so you get `article-pipeline/SKILL.md`. Copy the folder to:
   - Windows: `C:\Users\<you>\.claude\skills\article-pipeline`
   - Mac/Linux: `~/.claude/skills/article-pipeline`
3. Restart Claude Code. In a new session switch the model to Opus: `/model claude-opus-5-5`.
4. Type: `Make a landing page about <topic>, keyword <keyword>, video <YouTube URL>`.
   The skill asks only for what is missing, then runs the whole pipeline and gives back a zip package.

No API key is needed. Optional: set `SUPADATA_API_KEY` or `SERPER_API_KEY` as environment variables.
Nothing is published; a person reviews the package.
