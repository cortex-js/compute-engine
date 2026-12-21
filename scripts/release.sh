#! bash

# Usage: npm run release [-- <patch|minor|major|x.y.z>] [force | remote] [--yes]
#
# Without a version argument, the release is a minor release, except when
# the previous run stopped before the upload (see "Resuming" below).
#
# `force` (`npm run release force`, or `npm run release -- patch force`)
# skips the checks that take the longest: the Prettier step and lint of
# scripts/release-checks.sh, and the full test suite of the publish check
# (scripts/prepublish-check.sh). The other checks run: the state of the
# tree, the login, the issue ledger, the documentation references, the
# circular imports, the script tests, the corpus pipeline and the build. Use
# it when the content was tested before the release commit. The nightly
# full run still tests the released commit afterwards.
#
# `remote` (`npm run release -- patch remote`) runs the full test suite of
# the publish check on univac, the user's other machine (the WSL Linux side,
# through `~/.claude/scripts/remote-jest.mjs`), instead of here under the box
# lock: `scripts/ci-nightly.sh run --remote`. Every other check runs here as
# usual, and nothing is skipped. A test file that fails in that run is run
# again alone on univac too. When univac cannot be reached the release stops
# before the upload; run it again without `remote`. CE_RELEASE_REMOTE names
# another host (default univac.local).
#
# Makes a release in one command:
#
#   1. Refuses unless the current branch is main, GitHub's main has no
#      commit that the local main does not have, the tree has no
#      uncommitted change and nothing is staged, and npm accepts the login
#      (`npm whoami`). Then runs
#      the checks of `npm run ci` that the full test suite does not run
#      (scripts/release-checks.sh). These checks run first so that a refusal
#      leaves nothing to undo.
#   2. `npm version <bump> --no-git-tag-version`. Its `version` hook
#      (scripts/version.sh) gives the "## [Unreleased]" section of
#      CHANGELOG.md the heading of the version and date, leaves an empty
#      "## [Unreleased]" heading above it, and writes the version of the VS
#      Code extension.
#   3. `npm run doc`, after the version change, so that the generated
#      references show the release version.
#   4. Shows the changed files and asks for confirmation (`--yes` skips the
#      question), then commits them as "<version>".
#   5. `npm publish`, in a worktree at the release commit (PUBLISH_WT), not
#      in the main tree: other sessions commit and write files in the main
#      tree during the release, and none of that changes what is built,
#      tested and uploaded, or stops the release. Its hooks build the
#      package, run the full test suite (the standard tier) at the release
#      commit when no passing run covers it, and upload the package
#      (scripts/prepublish-check.sh). It has no step after the upload (step 8
#      packages the VS Code extension), so a non-zero exit of `npm publish`
#      means that the upload did not happen.
#   6. Tags the release commit `v<version>`, only after the upload, so that a
#      failed publish leaves no tag to move. The tag names the commit made in
#      step 4, not the HEAD of that moment: another session can commit
#      during the publish. The publish check refuses, before the upload,
#      when HEAD is not that commit (CE_RELEASE_SHA); in the worktree it
#      always is.
#   7. Pushes the release commit to main and the tag to origin, in one atomic
#      push: GitHub gets both or neither. The push names the release commit,
#      not the branch tip, so a commit that another session made after the
#      release commit is not pushed. When the push fails, the release is
#      still published and tagged: the script prints the push command,
#      continues with step 8, and exits 1 at the end.
#   8. Packages the VS Code extension (scripts/package-vsix.sh) in the same
#      worktree, copies it to vscode-epsil/epsil.vsix in the main tree, and
#      removes the worktree.
#
# When step 5 fails, the release commit stays and nothing is published. Fix
# the cause, commit, and run `npm run release` again, with no version
# argument: it resumes the release.
#
# Resuming: with no version argument, the release resumes when the version
# in package.json was never published. That is the case when HEAD descends
# from a commit whose message is that version, the tag v<version> does not
# exist, and the registry answers that the version does not exist. The
# release then skips step 2 and publishes HEAD under that version. Step 3
# runs again, and step 4 commits the documentation only when it changed
# (message "<version>: documentation"). Steps 1 and 5 to 8 run as usual. A
# version argument always makes a new version.

set -o pipefail
cd "$(dirname "$0")/.."

BUMP="minor"
BUMP_GIVEN=0
YES=1
FORCE=0
REMOTE=0
for arg in "$@"; do
  case "$arg" in
    --yes) YES=1 ;;
    force | --force) FORCE=1 ;;
    remote | --remote) REMOTE=1 ;;
    patch | minor | major) BUMP="$arg" BUMP_GIVEN=1 ;;
    [0-9]*.[0-9]*.[0-9]*) BUMP="$arg" BUMP_GIVEN=1 ;;
    *)
      echo "Usage: npm run release [-- <patch|minor|major|x.y.z>] [force | remote] [--yes]" >&2
      exit 2
      ;;
  esac
done
# scripts/release-checks.sh and scripts/prepublish-check.sh read it.
if [ "$FORCE" -eq 1 ] && [ "$REMOTE" -eq 1 ]; then
  echo "✗ force skips the full test suite, and remote says where it runs: use one of them." >&2
  exit 2
fi
# scripts/prepublish-check.sh reads it.
if [ "$REMOTE" -eq 1 ]; then
  export CE_RELEASE_REMOTE="${CE_RELEASE_REMOTE:-univac.local}"
  echo "→ remote: the full test suite runs on $CE_RELEASE_REMOTE."
fi
if [ "$FORCE" -eq 1 ]; then
  export CE_RELEASE_FORCE=1
  printf '⚠ force: the Prettier step, lint and the full test suite are skipped.'
fi

fail() {
  echo ""
  echo "✗ $1"
  echo ""
  exit 1
}

# The files that steps 2 and 3 write. The documentation list is the output of
# scripts/doc.sh.
VERSION_FILES="package.json package-lock.json CHANGELOG.md vscode-epsil/package.json vscode-epsil/package-lock.json"
DOC_FILES="src/api.md src/epsil/docs/errors.md src/epsil/docs/library.md src/epsil/docs/reference src/epsil/docs/search-symbols.json"

# Step 1: checks that change nothing.
if [ -n "$(git diff --cached --name-only)" ]; then
  fail "Files are staged. Commit them then run the release again."
fi
# Step 7 pushes the release commit to main, so the release must be made on
# main.
BRANCH=$(git symbolic-ref --short -q HEAD)
if [ "$BRANCH" != "main" ]; then
  fail "The current branch is '${BRANCH:-(detached HEAD)}', not main. Switch to main, then run the release again."
fi
# Step 7 pushes after the upload, so a push that would fail must stop the
# release here, before anything changes. A trial push (`--dry-run`) sends
# nothing and changes no ref, but it signs in to origin and asks it whether
# the push would be accepted. It fails when the credentials are refused, when
# origin cannot be reached, and when main on origin has a commit that the
# local main does not have (the push is not a fast-forward). A read such as
# `git ls-remote` would not find the first case: the repository is public,
# so a read needs no credentials.
PUSH_TRIAL=$(git push --dry-run --atomic origin HEAD:refs/heads/main 2>&1) || {
  printf '%s\n' "$PUSH_TRIAL"
  fail "A trial push to main on origin failed (above), so the release could not be pushed after the upload. Nothing was changed. When main on origin has commits that the local main does not have, get them into the local main; otherwise fix the access to origin. Then run the release again."
}
# The files that the release writes must have no uncommitted change: the
# release would overwrite it, commit it, or remove it with the undo command
# below. The publish check allows uncommitted markdown outside src/ and
# test/, CHANGELOG.md included, so it does not cover this case.
# shellcheck disable=SC2086 # The file lists are split on purpose.
OWN_CHANGES=$(git status --porcelain --untracked-files=all -- $VERSION_FILES $DOC_FILES)
if [ -n "$OWN_CHANGES" ]; then
  echo "$OWN_CHANGES"
  fail "The release writes these files, and they have uncommitted changes. Commit or remove them, then run the release again."
fi
# The same rule as the check of `npm publish` (scripts/prepublish-check.sh),
# so that a tree it refuses is refused here, before the version changes:
# `suite-status.mjs release-check` exits 1 for an uncommitted change or an
# untracked file that a test can see, and exits 3 when no passing full run
# covers HEAD (the publish then runs the suite). Without that helper, any
# uncommitted change or untracked file is refused.
SUITE_STATUS="$HOME/.claude/scripts/suite-status.mjs"
if [ -f "$SUITE_STATUS" ]; then
  CHECK_OUTPUT=$(node "$SUITE_STATUS" release-check --repo . 2>&1)
  CHECK_STATUS=$?
  case "$CHECK_STATUS" in
    0) ;;
    3)
      # A failed full run is worth knowing before the release commit: the
      # suite that the publish runs will probably fail too.
      if printf '%s' "$CHECK_OUTPUT" | grep -q 'latest full run at .* failed'; then
        echo "⚠ $CHECK_OUTPUT"
      fi
      ;;
    1)
      echo "$CHECK_OUTPUT"
      fail "Commit, then run the release again."
      ;;
    *)
      echo "$CHECK_OUTPUT"
      fail "The release check failed with exit $CHECK_STATUS: it cannot tell whether the tree is clean."
      ;;
  esac
elif [ "${GITHUB_ACTIONS:-}" != "true" ] && [ "${CE_FULL_SUITE_PASSED:-}" != "1" ]; then
  # prepublish-check.sh refuses in this case too, but only after the release
  # commit.
  fail "$SUITE_STATUS is missing, so the publish check cannot tell whether the full test suite passed. Run 'npm run ci:extended'; if it passes, run 'CE_FULL_SUITE_PASSED=1 npm run release -- $BUMP'."
elif [ -n "$(git status --porcelain --untracked-files=all)" ]; then
  git status --short --untracked-files=all
  fail "The tree has uncommitted changes or untracked files (above). Commit or remove them, then run the release again."
fi
# npm settings that change what the release does: with ignore-scripts,
# `npm version` and `npm publish` skip their hooks (the changelog, the build,
# the checks); with dry-run, `npm publish` uploads nothing, but the commit and
# the tag would still be made.
for setting in ignore-scripts dry-run; do
  if [ "$(npm config get "$setting")" = "true" ]; then
    fail "The npm setting '$setting' is on. Turn it off ('npm config delete $setting', or unset npm_config_$(printf '%s' "$setting" | tr - _)), then run the release again."
  fi
done
REGISTRY=$(npm config get registry)
NPM_USER=$(npm whoami --registry "$REGISTRY" 2>/dev/null) ||
  fail "Not authenticated with $REGISTRY. Run 'npm login', then run the release again."
# registry_has_version <version>: prints "yes" when the registry has
# $PACKAGE@<version>, "no" when it answers that the version does not exist
# (error E404), and "unknown" for any other answer, such as a network error.
PACKAGE=$(node -pe "require('./package.json').name")
registry_has_version() {
  npm view "$PACKAGE@$1" version --json 2>/dev/null | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      let v; try { v = JSON.parse(s); } catch { v = undefined; }
      if (v === process.argv[1]) console.log("yes");
      else if (v?.error?.code === "E404") console.log("no");
      else console.log("unknown");
    });' "$1"
}
# Resuming (see the header): the version in package.json has a release
# commit and was never tagged nor published.
OLD_VERSION=$(node -pe "require('./package.json').version")
RESUME=0
if [ "$BUMP_GIVEN" -eq 0 ] && ! git rev-parse -q --verify "refs/tags/v$OLD_VERSION" > /dev/null; then
  PENDING_SHA=$(git log --format='%H%x09%s' HEAD | awk -F '\t' -v v="$OLD_VERSION" '$2 == v { print $1; exit }')
  if [ -n "$PENDING_SHA" ]; then
    case "$(registry_has_version "$OLD_VERSION")" in
      no) RESUME=1 ;;
      yes) ;;
      *) fail "The registry did not say whether $PACKAGE@$OLD_VERSION exists (network error?), so the release cannot tell whether to resume it. Nothing was changed. Run the release again." ;;
    esac
  fi
fi
if [ "$RESUME" -eq 1 ]; then
  echo "→ Resuming $OLD_VERSION: its release commit ${PENDING_SHA:0:9} was never published. HEAD is published as $OLD_VERSION, with no new version. To make a new version instead, name it: npm run release -- minor"
fi
# echo "✓ Authenticated with $REGISTRY as $NPM_USER"
# The checks of `npm run ci` that the full suite does not run, after a
# Prettier step that formats the source and commits the files that changed
# (scripts/release-checks.sh). They are skipped when the caller says that
# `npm run ci:extended` passed, as the publish check does (GITHUB_ACTIONS=true
# or CE_FULL_SUITE_PASSED=1): `ci:extended` runs all of them and checks the
# formatting.
# The issue ledger (docs/ISSUE_TRACKING.md, "Releases"): every issue the
# board assigned to this version is fixed or closed, and no confirmed P0 is
# open. The version is computed from $BUMP here, before anything changes, so
# that a refusal costs nothing. The command prints the open items.
if [ "$RESUME" -eq 1 ]; then
  NEXT_VERSION="$OLD_VERSION"
else
  NEXT_VERSION=$(node -e '
    const [cur, bump] = process.argv.slice(1);
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(cur);
    let [major, minor, patch] = m.slice(1).map(Number);
    if (bump === "major") { major++; minor = 0; patch = 0; }
    else if (bump === "minor") { minor++; patch = 0; }
    else if (bump === "patch") patch++;
    else { console.log(bump); process.exit(0); }
    console.log(`${major}.${minor}.${patch}`);
  ' "$OLD_VERSION" "$BUMP")
fi
if [ -d issues ]; then
  ISSUES_STATUS=0
  node scripts/issues.mjs release "$NEXT_VERSION" || ISSUES_STATUS=$?
  case $ISSUES_STATUS in
    0) ;;
    1) fail "The issues above block $NEXT_VERSION. Nothing was changed. Fix, close or reassign them, then run the release again." ;;
    *) fail "scripts/issues.mjs failed with exit status $ISSUES_STATUS (above). Nothing was changed." ;;
  esac
fi
if [ "${GITHUB_ACTIONS:-}" != "true" ] && [ "${CE_FULL_SUITE_PASSED:-}" != "1" ]; then
  bash scripts/release-checks.sh ||
    fail "A release check failed (above). Nothing was changed, except the formatting commit when the 'Formatting' line names one. Fix the cause, commit, then run the release again."
fi
# CHECKED_SHA is the HEAD when the release checks ended. It is read after
# them, because their formatting step can commit. Step 4 names the commits
# that other sessions made after it (warn_unchecked).
CHECKED_SHA=$(git rev-parse HEAD)
# warn_unchecked <commit>: when other sessions committed between the release
# checks and <commit> (included), name those commits and continue. The release checks
# read the files of the main tree, which hold the uncommitted work of other
# sessions too, so they never checked exactly one commit; what they check
# (formatting, lint, documentation references, circular imports, the script
# tests, the corpus pipeline) does not go into the package. The build and the
# full suite of step 5 run at the release commit, which contains these
# commits.
warn_unchecked() {
  local unchecked
  unchecked=$(git log --format='    %h %s' "$CHECKED_SHA..$1" | cut -c1-100)
  if [ -n "$unchecked" ]; then
    echo "⚠ Commits made after the release checks; the build and the full suite at the release commit test them, the release checks did not see them:"
    printf '%s\n' "$unchecked"
  fi
}
# scripts/version.sh gives the entries under the "## [Unreleased]" heading
# the heading of the version and date, and leaves an empty "## [Unreleased]"
# heading above it. With no entry there the release has no changelog entry.
# A resumed release has its heading already; the entries under
# "## [Unreleased]" were then added after the release commit.
if [ "$RESUME" -eq 1 ]; then
  if node scripts/changelog-release.mjs has-entries; then
    echo "⚠ CHANGELOG.md has entries under '## [Unreleased]': they stay there, not under $OLD_VERSION."
  fi
elif ! node scripts/changelog-release.mjs has-entries; then
  echo "⚠ CHANGELOG.md has no entry under '## [Unreleased]': this release gets no changelog entry."
fi

# Step 2: the version. A resumed release keeps its version.
if [ "$RESUME" -eq 0 ]; then
  bash scripts/run-quietly.sh "→ Version ($BUMP)" npm version "$BUMP" --no-git-tag-version ||
    fail "npm version failed. Restore the changed files listed by 'git status' before running the release again."
fi
VERSION=$(node -pe "require('./package.json').version")
TAG="v$VERSION"
if git rev-parse -q --verify "refs/tags/$TAG" > /dev/null; then
  fail "The tag $TAG exists already. Restore the files changed by 'npm version' (git status lists them)."
fi
# The version must be new on the registry too. Step 5 relies on this: when
# the upload fails, finding this version on the registry then proves that
# this release uploaded it.
case "$(registry_has_version "$VERSION")" in
  no) ;;
  yes) fail "$PACKAGE@$VERSION is already on the registry. Restore the files changed by 'npm version' (git status lists them), then choose another version." ;;
  *) fail "The registry did not say whether $PACKAGE@$VERSION exists (network error?). Restore the files changed by 'npm version' (git status lists them), then run the release again." ;;
esac

# Step 3: the documentation.
# undo_hint: the command that removes the changes of steps 2 and 3.
undo_hint() {
  echo "  To remove them: git restore --staged --worktree -- $VERSION_FILES $DOC_FILES"
  echo "  (and delete any new file that 'git status' lists under src/epsil/docs/reference)."
}

bash scripts/run-quietly.sh "→ Documentation" npm run doc || {
  echo ""
  echo "✗ npm run doc failed. The version change ($OLD_VERSION → $VERSION) is in the tree, not committed."
  undo_hint
  exit 1
}

# Step 4: the release commit. A resumed release whose documentation did not
# change has nothing to commit: HEAD is published.
COMMIT_MESSAGE="$VERSION"
[ "$RESUME" -eq 1 ] && COMMIT_MESSAGE="$VERSION: documentation"
# shellcheck disable=SC2086 # The file lists are split on purpose.
if [ "$RESUME" -eq 1 ] && [ -z "$(git status --porcelain --untracked-files=all -- $VERSION_FILES $DOC_FILES)" ]; then
  RELEASE_SHA=$(git rev-parse HEAD)
  warn_unchecked "$RELEASE_SHA"
  echo "✓ Nothing to commit: HEAD ${RELEASE_SHA:0:9} is published as $VERSION"
else
  # shellcheck disable=SC2086 # The file lists are split on purpose.
  git add -- $VERSION_FILES $DOC_FILES || fail "git add failed."
  echo ""
  if [ "$RESUME" -eq 1 ]; then
    echo "  Release $VERSION, resumed. Documentation changes to commit:"
  else
    echo "  Release $OLD_VERSION → $VERSION. Changes to commit:"
  fi
  # shellcheck disable=SC2086 # The file lists are split on purpose.
  git diff --cached --stat -- $VERSION_FILES $DOC_FILES
  echo ""
  # The staged content of the release files, as shown above. It is compared
  # again after the question: another session can stage a change meanwhile.
  # shellcheck disable=SC2086 # The file lists are split on purpose.
  SHOWN_INDEX=$(git ls-files -s -- $VERSION_FILES $DOC_FILES)
  if [ "$YES" -ne 1 ]; then
    read -r -p "Commit these changes as \"$COMMIT_MESSAGE\" and publish? [y/N] " answer
    case "$answer" in
      y | Y | yes) ;;
      *)
        echo ""
        echo "✗ Stopped. The changes are staged, not committed."
        undo_hint
        exit 1
        ;;
    esac
  fi
  # `git commit --only` commits the working-tree content of these files, so
  # a file changed after the list above was shown would go in unseen.
  # shellcheck disable=SC2086 # The file lists are split on purpose.
  if [ -n "$(git diff --name-only -- $VERSION_FILES $DOC_FILES)" ] ||
    [ "$(git ls-files -s -- $VERSION_FILES $DOC_FILES)" != "$SHOWN_INDEX" ] ||
    [ "$(node -pe "require('./package.json').version")" != "$VERSION" ]; then
    git diff --stat -- $VERSION_FILES $DOC_FILES
    echo ""
    echo "✗ These files changed after the list above was shown. Nothing was committed."
    undo_hint
    exit 1
  fi
  # `--only` commits these files and nothing else: another session can stage
  # its own files while the question waits.
  BEFORE_SHA=$(git rev-parse HEAD)
  # shellcheck disable=SC2086 # The file lists are split on purpose.
  git commit -q -m "$COMMIT_MESSAGE" --only -- $VERSION_FILES $DOC_FILES ||
    fail "git commit failed. The changes are staged."
  # Another session can commit just before or just after `git commit`, so
  # HEAD may not be the release commit. It is the one commit after BEFORE_SHA
  # whose message is COMMIT_MESSAGE and whose package.json has VERSION.
  RELEASE_SHA=""
  while IFS=$'\t' read -r sha subject; do
    if [ "$subject" = "$COMMIT_MESSAGE" ] &&
      [ "$(git show "$sha:package.json" | node -pe 'JSON.parse(require("fs").readFileSync(0, "utf8")).version')" = "$VERSION" ]; then
      [ -n "$RELEASE_SHA" ] && fail "Two commits after ${BEFORE_SHA:0:9} have the message \"$COMMIT_MESSAGE\". Nothing was published. Find the release commit with 'git log'."
      RELEASE_SHA="$sha"
    fi
  done < <(git log --format='%H%x09%s' "$BEFORE_SHA..HEAD")
  [ -n "$RELEASE_SHA" ] ||
    fail "git commit succeeded, but no commit after ${BEFORE_SHA:0:9} has the message \"$COMMIT_MESSAGE\". Nothing was published. Find the release commit with 'git log'."
  # The parent: the release commit is not a commit of another session.
  warn_unchecked "$RELEASE_SHA^"
  echo "✓ Committed ${RELEASE_SHA:0:9} \"$COMMIT_MESSAGE\""
fi

# Step 5: the publish, with the build and test checks of its hooks.
# CE_RELEASE_SHA makes prepublish-check.sh refuse, before the upload, when
# HEAD is not the release commit (another session committed meanwhile).
# CE_RELEASE_UPLOAD_MARK: prepublish-check.sh creates this file when its last
# check before the upload passes. A failure without it happened before the
# upload. A failure with it can come after a successful upload (for example,
# the connection drops before the registry answers), so the registry decides.
UPLOAD_MARK="$(git rev-parse --absolute-git-dir)/ce-release-upload-mark"
rm -f "$UPLOAD_MARK"
# PUBLISH_WT: a detached worktree at the release commit, with the main
# tree's node_modules linked in (as scripts/ci-nightly.sh does). A worktree
# left by an earlier release that stopped is removed first. It is kept when
# a step fails, for a look, and removed after step 8.
PUBLISH_WT="${XDG_STATE_HOME:-$HOME/.local/state}/compute-engine-release/worktree"
# scripts/worktree-node-modules.mjs links node_modules and removes the
# worktree: on Windows the link is a junction, which `git worktree remove`
# must never reach.
remove_publish_wt() {
  if [ -e "$PUBLISH_WT" ]; then
    node scripts/worktree-node-modules.mjs remove "$(pwd -P)" "$PUBLISH_WT"
  fi
  git worktree prune
}
remove_publish_wt
mkdir -p "$(dirname "$PUBLISH_WT")"
if ! git worktree add -q --detach "$PUBLISH_WT" "$RELEASE_SHA" ||
  ! node scripts/worktree-node-modules.mjs link "$PUBLISH_WT" "$(pwd -P)/node_modules"; then
  fail "Could not make the publish worktree $PUBLISH_WT. Nothing was published. The release commit ${RELEASE_SHA:0:9} stays: run 'npm run release' again, with no version argument."
fi
echo "→ Publishing from a worktree at ${RELEASE_SHA:0:9}: $PUBLISH_WT"
if ! (cd "$PUBLISH_WT" && CE_RELEASE_SHA="$RELEASE_SHA" CE_RELEASE_UPLOAD_MARK="$UPLOAD_MARK" npm publish); then
  if [ ! -f "$UPLOAD_MARK" ]; then
    echo ""
    echo "  To publish without the full test suite: npm run release force"
    fail "npm publish failed before the upload; nothing was published. The release commit ${RELEASE_SHA:0:9} stays. Fix the cause, commit, then run 'npm run release' again with no version argument: it resumes $VERSION."
  fi
  rm -f "$UPLOAD_MARK"
  # The registry can take several minutes to show a new version: ask every
  # 30 seconds, for up to 10 minutes.
  echo ""
  echo "npm publish failed during the upload. Asking the registry whether $PACKAGE@$VERSION is there (up to 10 minutes)…"
  FOUND=0
  for _ in $(seq 1 20); do
    if [ "$(registry_has_version "$VERSION")" = "yes" ]; then
      FOUND=1
      break
    fi
    sleep 30
  done
  if [ "$FOUND" -ne 1 ]; then
    fail "The registry does not show $PACKAGE@$VERSION after 10 minutes: the upload most likely failed. The release commit ${RELEASE_SHA:0:9} stays. Run 'npm publish' again in $PUBLISH_WT, then 'git tag $TAG ${RELEASE_SHA:0:9}', then 'git push --atomic origin $RELEASE_SHA:refs/heads/main refs/tags/$TAG', then 'bash scripts/package-vsix.sh' in $PUBLISH_WT."
  fi
  echo "✓ The registry shows $PACKAGE@$VERSION: the upload succeeded."
fi
rm -f "$UPLOAD_MARK"

# Step 6: the tag.
git tag "$TAG" "$RELEASE_SHA" ||
  fail "Published, but 'git tag $TAG $RELEASE_SHA' failed. Run it by hand, then 'git push --atomic origin $RELEASE_SHA:refs/heads/main refs/tags/$TAG', then 'bash scripts/package-vsix.sh' in $PUBLISH_WT."
echo "✓ Published $VERSION and tagged ${RELEASE_SHA:0:9} as $TAG"

# Step 7: the push. It names the release commit, not the branch tip: another
# session can commit after the release commit, and that commit must not go to
# GitHub with the release. `--atomic` makes GitHub take both refs or neither,
# so the tag is never on GitHub without its commit on main.
# The push runs with its output shown, not through scripts/run-quietly.sh:
# git can ask for credentials, and the question must be visible.
PUSH_COMMAND="git push --atomic origin $RELEASE_SHA:refs/heads/main refs/tags/$TAG"
PUSHED=0
echo "→ Push"
if git push --atomic origin "$RELEASE_SHA:refs/heads/main" "refs/tags/$TAG"; then
  PUSHED=1
else
  # The trial push of step 1 passed, so the most likely cause is a commit
  # pushed to main on origin during the release. The release commit can then
  # reach main only through a merge: the command above would fail again.
  # `git merge-base` fails too when the commit on origin is not in the local
  # repository, which also means that origin has a commit that this tree
  # does not have.
  REMOTE_MAIN=$(git ls-remote origin refs/heads/main | cut -f1)
  if [ -n "$REMOTE_MAIN" ] && ! git merge-base --is-ancestor "$REMOTE_MAIN" "$RELEASE_SHA" 2> /dev/null; then
    PUSH_COMMAND="git pull --no-rebase origin main && git push origin main && git push origin refs/tags/$TAG"
    echo ""
    echo "⚠ The package is published and tagged, but main on origin moved during the release (${REMOTE_MAIN:0:9}), so the release commit cannot be pushed as it is. Merge main from origin into the local main, then push main and the tag:"
  else
    echo ""
    echo "⚠ The package is published and tagged, but the push failed (above). Fix the cause, then run:"
  fi
  echo "    $PUSH_COMMAND"
fi
# fail_after_push: like fail, and repeats the push command when the push
# failed, so that the last lines on the screen show every step still to do.
fail_after_push() {
  if [ "$PUSHED" -ne 1 ]; then
    echo ""
    echo "⚠ The commit and the tag are not pushed. Run: $PUSH_COMMAND"
  fi
  fail "$1"
}

# Step 8: the VS Code extension.
# The extension bundles the engine from the source files on disk, so it is
# packaged in the publish worktree, which holds the release commit and
# nothing else, whatever other sessions do in the main tree.
bash "$PUBLISH_WT/scripts/package-vsix.sh" ||
  fail_after_push "✗ The package is published and tagged, but packaging the VS Code extension failed. Fix the cause, then run 'bash scripts/package-vsix.sh' in $PUBLISH_WT (a checkout of $TAG)."
cp "$PUBLISH_WT/vscode-epsil/epsil.vsix" vscode-epsil/epsil.vsix ||
  fail_after_push "✗ The package is published and tagged, but copying the VS Code extension failed: it is $PUBLISH_WT/vscode-epsil/epsil.vsix."
remove_publish_wt
echo "✓ VS Code extension: $(pwd -P)/vscode-epsil/epsil.vsix"
echo ""
if [ "$PUSHED" -ne 1 ]; then
  echo "✗ Released $VERSION, but the commit and the tag are not pushed. Run:"
  echo "    $PUSH_COMMAND"
  exit 1
fi
echo "✓ Released $VERSION, pushed ${RELEASE_SHA:0:9} to main and $TAG to origin."
