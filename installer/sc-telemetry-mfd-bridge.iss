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
AppUpdatesURL={#AppURL}/releases
DefaultDirName={localappdata}\Programs\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=dist
OutputBaseFilename=SC-Telemetry-MFD-Bridge-Setup-v{#AppVersion}
SetupIconFile=sc-telemetry-mfd.ico
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
VersionInfoVersion={#AppVersion}.0
VersionInfoProductName={#AppName}
VersionInfoDescription=Star Citizen Telemetry MFD Web Bridge & Controls Editor
Uninstallable=yes
CreateUninstallRegKey=yes
UninstallDisplayName={#AppName}
UninstallDisplayIcon={app}\sc-telemetry-mfd.ico
CloseApplications=yes
CloseApplicationsFilter=*.exe,*.dll
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "startup"; Description: "Start SC Telemetry MFD Bridge automatically when Windows starts"; GroupDescription: "Startup (optional):"; Flags: unchecked

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\node.exe"; Parameters: """{app}\launch-gui.js"""; WorkingDir: "{app}"; IconFilename: "{app}\sc-telemetry-mfd.ico"; Comment: "Open SC Telemetry MFD Bridge Control Center & Controls Editor"
Name: "{group}\{#AppName} (Demo Mode)"; Filename: "{app}\node.exe"; Parameters: """{app}\launch-gui.js"" --demo"; WorkingDir: "{app}"; IconFilename: "{app}\sc-telemetry-mfd.ico"; Comment: "Launch SC Telemetry MFD Bridge in Demo Mode"
Name: "{group}\Uninstall {#AppName}"; Filename: "{uninstallexe}"; IconFilename: "{app}\sc-telemetry-mfd.ico"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\node.exe"; Parameters: """{app}\launch-gui.js"""; WorkingDir: "{app}"; IconFilename: "{app}\sc-telemetry-mfd.ico"; Tasks: desktopicon; Comment: "Open SC Telemetry MFD Bridge Control Center"
Name: "{userstartup}\{#AppName}"; Filename: "{app}\node.exe"; Parameters: """{app}\launch-gui.js"" --no-window"; WorkingDir: "{app}"; IconFilename: "{app}\sc-telemetry-mfd.ico"; Tasks: startup; Comment: "Start SC Telemetry MFD Bridge in the background on login"

[Run]
Filename: "{app}\node.exe"; Parameters: """{app}\launch-gui.js"""; WorkingDir: "{app}"; Description: "Launch {#AppName} Control Center now"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{app}\adb\adb.exe"; Parameters: "kill-server"; WorkingDir: "{app}\adb"; Flags: runhidden skipifdoesntexist; RunOnceId: "StopBundledAdb"

[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Code]
procedure TerminateProcessesInDir(const AppDir: String);
var
  Locator, WMIService, Processes, Proc: Variant;
  Prefix, ExePath: String;
  I, Count: Integer;
begin
  if AppDir = '' then Exit;
  Prefix := Lowercase(AddBackslash(AppDir));
  try
    Locator := CreateOleObject('WbemScripting.SWbemLocator');
    WMIService := Locator.ConnectServer('.', 'root\cimv2');
    Processes := WMIService.ExecQuery(
      'SELECT ProcessId, ExecutablePath FROM Win32_Process WHERE Name = ''node.exe'' OR Name = ''adb.exe'''
    );
    Count := Processes.Count;
    for I := 0 to Count - 1 do
    begin
      Proc := Processes.ItemIndex(I);
      if not VarIsNull(Proc.ExecutablePath) then
      begin
        ExePath := Lowercase(String(Proc.ExecutablePath));
        if Pos(Prefix, ExePath) = 1 then
        begin
          try
            Proc.Terminate(0);
          except
            { Process already exited }
          end;
        end;
      end;
    end;
  except
    { WMI unavailable; continue }
  end;
end;

procedure TerminateBridgeGuiWindows;
var
  Locator, WMIService, Processes, Proc: Variant;
  CmdLine: String;
  I, Count: Integer;
begin
  try
    Locator := CreateOleObject('WbemScripting.SWbemLocator');
    WMIService := Locator.ConnectServer('.', 'root\cimv2');
    Processes := WMIService.ExecQuery(
      'SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = ''msedge.exe'' OR Name = ''chrome.exe'''
    );
    Count := Processes.Count;
    for I := 0 to Count - 1 do
    begin
      Proc := Processes.ItemIndex(I);
      if not VarIsNull(Proc.CommandLine) then
      begin
        CmdLine := Lowercase(String(Proc.CommandLine));
        { Only target the isolated Bridge Control Center --app profile, never normal browser windows }
        if Pos('sc telemetry mfd\gui-profile', CmdLine) > 0 then
        begin
          try
            Proc.Terminate(0);
          except
            { Process already exited }
          end;
        end;
      end;
    end;
  except
    { WMI unavailable; continue }
  end;
end;

procedure StopRunningBridge(const AppDir: String);
var
  Http: Variant;
  AdbExe: String;
  ResultCode: Integer;
begin
  { 1. Ask a running Bridge on localhost:8080 to shut down gracefully via loopback API }
  try
    Http := CreateOleObject('WinHttp.WinHttpRequest.5.1');
    Http.SetTimeouts(400, 400, 800, 800);
    Http.Open('POST', 'http://127.0.0.1:8080/api/shutdown', False);
    Http.Send('');
    Sleep(450);
  except
    { Bridge is not running; nothing to stop }
  end;

  { 2. Stop bundled ADB daemon cleanly so adb.exe / DLLs are unlocked }
  AdbExe := AddBackslash(AppDir) + 'adb\adb.exe';
  if FileExists(AdbExe) then
  begin
    Exec(AdbExe, 'kill-server', ExtractFileDir(AdbExe), SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Sleep(250);
  end;

  { 3. Force-close any remaining Bridge GUI app window & node/adb processes inside AppDir }
  TerminateBridgeGuiWindows;
  TerminateProcessesInDir(AppDir);
  Sleep(350);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  { Stop the running Bridge BEFORE Inno Setup runs its Restart Manager file-in-use check }
  if CurPageID = wpReady then
  begin
    StopRunningBridge(ExpandConstant('{app}'));
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  { Also handles /SILENT and /VERYSILENT installs where NextButtonClick is not called }
  StopRunningBridge(ExpandConstant('{app}'));
  Result := '';
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  DataDir: String;
begin
  if CurUninstallStep = usUninstall then
  begin
    StopRunningBridge(ExpandConstant('{app}'));
  end
  else if CurUninstallStep = usPostUninstall then
  begin
    DataDir := ExpandConstant('{userappdata}\SC Telemetry MFD');
    if DirExists(DataDir) and (not UninstallSilent) then
    begin
      if MsgBox(
        'Do you also want to remove your saved Star Citizen Bridge settings and custom Controls layouts?' + #13#10 + #13#10 + DataDir,
        mbConfirmation,
        MB_YESNO or MB_DEFBUTTON2
      ) = IDYES then
      begin
        DelTree(DataDir, True, True, True);
      end;
    end;
  end;
end;
