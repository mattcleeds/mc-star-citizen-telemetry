; Inno Setup 6/7 script for SC Telemetry MFD Web Bridge (Per-User, No UAC Required)
; Bundles official OpenJS-signed node.exe + Bridge Control Center GUI + Controls Editor
; Build via: .\scripts\build-installer.ps1

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
#if AppVersion == ""
  #define AppVersion "1.0.0"
#endif

#define AppName "SC Telemetry MFD Bridge"
#define AppPublisher "SC Telemetry MFD"
#define AppURL "https://github.com/mattcleeds/mc-star-citizen-telemetry"
#define StageDir "dist\stage"

[Setup]
AppId={{8E9E47A2-6D1C-4A28-9E3A-1D5A7C6B9F42}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} v{#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL={#AppURL}
AppSupportURL={#AppURL}
DefaultDirName={localappdata}\Programs\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=dist
OutputBaseFilename=SC-Telemetry-MFD-Bridge-Setup-v{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
VersionInfoVersion={#AppVersion}.0
VersionInfoProductName={#AppName}
VersionInfoDescription=Star Citizen Telemetry MFD Web Bridge & Controls Editor
UninstallDisplayName={#AppName}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "startup"; Description: "Start SC Telemetry MFD Bridge automatically when Windows starts"; GroupDescription: "Startup (optional):"; Flags: unchecked

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\node.exe"; Parameters: """{app}\launch-gui.js"""; WorkingDir: "{app}"; Comment: "Open SC Telemetry MFD Bridge Control Center & Controls Editor"
Name: "{group}\{#AppName} (Demo Mode)"; Filename: "{app}\node.exe"; Parameters: """{app}\launch-gui.js"" --demo"; WorkingDir: "{app}"; Comment: "Launch SC Telemetry MFD Bridge in Demo Mode"
Name: "{group}\Uninstall {#AppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\node.exe"; Parameters: """{app}\launch-gui.js"""; WorkingDir: "{app}"; Tasks: desktopicon; Comment: "Open SC Telemetry MFD Bridge Control Center"
Name: "{userstartup}\{#AppName}"; Filename: "{app}\node.exe"; Parameters: """{app}\launch-gui.js"" --no-window"; WorkingDir: "{app}"; Tasks: startup; Comment: "Start SC Telemetry MFD Bridge in the background on login"

[Run]
Filename: "{app}\node.exe"; Parameters: """{app}\launch-gui.js"""; WorkingDir: "{app}"; Description: "Launch {#AppName} Control Center now"; Flags: nowait postinstall skipifsilent
