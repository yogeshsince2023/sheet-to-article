#!/usr/bin/env bash
# Sheet-to-Article: one-command install on macOS or Linux. Run from the project folder.
set -e
cd "$(dirname "$0")"
echo; echo "=== Sheet-to-Article setup ==="; echo

# 1. Node 18+
command -v node >/dev/null || { echo "Node.js is not installed. Install the LTS version from https://nodejs.org then run ./setup.sh again."; exit 1; }
node -e 'process.exit(+process.versions.node.split(".")[0] >= 18 ? 0 : 1)' || { echo "Node.js is older than 18. Install the LTS version."; exit 1; }
echo "[1/8] Node.js OK"

# 2. Claude Code, signed in
export PATH="$HOME/.local/bin:$PATH"
if ! command -v claude >/dev/null; then
  echo "[2/8] Installing Claude Code..."
  curl -fsSL https://claude.ai/install.sh | bash
  export PATH="$HOME/.local/bin:$PATH"
fi
command -v claude >/dev/null || { echo "Claude Code could not be installed. Open a new terminal and run ./setup.sh again."; exit 1; }
claude update || true
echo "[2/8] Claude Code will open now. Sign in if asked, then type /exit to come back."
read -r -p "Press Enter to continue " _
claude || true

# 3. The skill
mkdir -p "$HOME/.claude/skills"
rm -rf "$HOME/.claude/skills/article-pipeline"
cp -R skill "$HOME/.claude/skills/article-pipeline"
echo "[3/8] Skill copied to ~/.claude/skills/article-pipeline"

# 4. npm install
echo "[4/8] Installing runner packages..."
npm install --no-audit --no-fund --omit=dev

# 5. .env
if [ ! -f .env ]; then node setup-env.js; else echo "[5/8] .env already exists; keeping it."; fi

# 6. Google sign-in
if [ ! -f credentials.json ]; then
  echo; echo "[6/8] credentials.json is missing. Put the OAuth 'Desktop app' client file from"
  echo "      Google Cloud into $(pwd) as credentials.json."
  read -r -p "Press Enter when done " _
fi
[ -f credentials.json ] || { echo "credentials.json still missing."; exit 1; }
echo "[6/8] Google sign-in: a browser opens. Use the Google account that owns the sheet."
node runner.js --login

# 7. Background service
echo "[7/8] Installing the background service..."
node install-service.js

# 8. Check
echo "[8/8] Checking the sheet, Drive folder and Claude..."
node runner.js --check || { echo "Check failed. Fix the FAIL lines, then run: node runner.js --check"; exit 1; }
echo; echo "=== CHECK PASSED. Add a row with Status = Queued in your sheet. ==="
