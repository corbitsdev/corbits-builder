# Signing the Windows installer

Windows' Smart App Control blocks programs that are unsigned and have no reputation, so an unsigned
installer cannot be run on a machine where it is on (the default on new Windows 11 PCs). The Windows
build is signed when a signing identity is configured, and built unsigned when none is.

Signing covers the installer, the uninstaller, `Corbits Builder.exe` and `bun.exe` (electron-builder
signs the `.exe` files it copies in as resources, which replaces bun's own signature with ours). It
also covers what electron-builder never reaches, because the server's `node_modules` is added after
packing: `srt-win.exe` (the sandbox helper) and native `.node` modules (`scripts/after-pack.cjs`).

Pick one identity. They cannot be combined.

## A certificate file (an OV or EV certificate from a certificate authority)

Repository secrets, read by electron-builder itself:

| Secret                     | Value                      |
| -------------------------- | -------------------------- |
| `WINDOWS_CSC_LINK`         | the `.pfx`, base64 encoded |
| `WINDOWS_CSC_KEY_PASSWORD` | its password               |

## Azure Artifact Signing

Repository variables (not secret): `WINDOWS_SIGN_PUBLISHER` (the certificate subject, exactly),
`WINDOWS_SIGN_ENDPOINT`, `WINDOWS_SIGN_ACCOUNT`, `WINDOWS_SIGN_PROFILE`. All four are required
together; setting some is an error. Repository secrets for the service principal allowed to sign:
`AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`.

## Not wired: SignPath

SignPath signs a finished artifact through its own GitHub Action, in a separate job after the build,
so it does not fit these settings. Wiring it means uploading the unsigned installer to SignPath and
publishing what comes back.

## Trying it without a purchased certificate

A self-signed certificate checks that the files get signed, though Windows will not trust it:

```powershell
$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=Corbits Test" -CertStoreLocation Cert:\CurrentUser\My
$password = ConvertTo-SecureString "test" -AsPlainText -Force
Export-PfxCertificate -Cert $cert -FilePath test.pfx -Password $password
$env:WIN_CSC_LINK = (Resolve-Path test.pfx); $env:WIN_CSC_KEY_PASSWORD = "test"
bun run --cwd apps/desktop package
Get-AuthenticodeSignature .desktop-build\release\win-unpacked\resources\server\node_modules\@anthropic-ai\sandbox-runtime\vendor\srt-win\x64\srt-win.exe
```
