# Releasing Tabula

Tagged releases are built and published by [`.github/workflows/release.yml`](.github/workflows/release.yml). The workflow runs when a `v*` tag is pushed, verifies the tag against the version in `Cargo.toml` and `app/package.json`, then builds and publishes a GitHub Release.

## What a release contains

| Target | Assets |
|---|---|
| Linux | `.AppImage`, `.deb`, `.rpm`, pacman `.tar.gz` |
| Windows | `.msi`, NSIS `.exe` installer (unsigned) |
| macOS | universal `.dmg` (Apple Silicon + Intel; unsigned) |
| Android | signed arm64-v8a `.apk` |
| Web / PWA | `Tabula-<version>-pwa.zip` and the [GitHub Pages app](https://chipcreates.github.io/backgammon/) |
| iOS | Use the PWA; no native build |

Every release also includes `SHA256SUMS` covering all uploaded assets.

## Cutting a release

1. Make sure `master` is green and the working tree is clean.
2. Bump the version in `Cargo.toml` (`[workspace.package] version`) and `app/package.json`; keep `app/package-lock.json` in sync. Update the release highlights if you keep them in `README.md` or a changelog.
3. Commit and push the version bump.
4. Create and push the tag:

   ```bash
   git tag -a v0.1.0 -m "Tabula 0.1.0"
   git push origin v0.1.0
   ```

5. Watch the **Release** workflow under GitHub Actions. It builds all five targets and publishes the release. The tag must be exactly `v` followed by the version in both files; otherwise the workflow fails before building.
6. Review the generated release notes and assets on the release page. The workflow uses GitHub's generated notes; edit the first release or any release whose highlights deserve a hand-written summary.

## Required repository secrets

The Android job needs the release keystore and its credentials stored as repository secrets:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Base64 of the release `.jks` (`base64 -w0 tabula-android-release.jks`) |
| `ANDROID_KEYSTORE_PASSWORD` | The keystore/key password from `keystore.properties` |
| `ANDROID_KEY_ALIAS` | `upload` (the key alias in the current keystore) |

The keystore and `keystore.properties` stay local/gitignored. Back up the keystore: Android updates must be signed with the same key. These are repository secrets, not values committed to the repo.

## Signing and platforms

- **Android** is signed with the local release key; the workflow decodes the keystore from secrets into `RUNNER_TEMP`.
- **Windows** and **macOS** builds are not code-signed or notarized yet. Users may see SmartScreen/Gatekeeper warnings.
- **macOS** is built as a universal binary (`--target universal-apple-darwin`) so one DMG covers Apple Silicon and Intel.
- **iOS** is served by the PWA; there is no native iOS target.

## Local equivalents

The release workflow uses the same recipes as local builds:

```bash
just shell-bundle              # Linux bundles (or run on Windows/macOS for native bundles)
just shell-bundle-universal    # macOS universal DMG
just android-apk               # signed arm64 APK, requires local keystore.properties
just pwa-build                 # Web/PWA build
```

To publish an emergency release without Actions, create the assets locally and attach them to a tag with `gh release create`.
