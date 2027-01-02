mod dav;
mod vault;
mod update;
#[cfg(any(target_os = "android",target_os = "windows"))]
use tauri::Manager;
#[cfg(target_os = "android")]
struct PhonePower(tauri::plugin::PluginHandle<tauri::Wry>);

#[tauri::command]
async fn battery_percent(app: tauri::AppHandle) -> Option<u8> {
    #[cfg(target_os="windows")]
    {
        #[repr(C)] struct PowerStatus { ac:u8, flag:u8, percent:u8, reserved:u8, life:u32, total:u32 }
        #[link(name="kernel32")] extern "system" { fn GetSystemPowerStatus(p:*mut PowerStatus)->i32; }
        let mut p=PowerStatus{ac:0,flag:255,percent:255,reserved:0,life:0,total:0};
        let _=app;
        if unsafe{GetSystemPowerStatus(&mut p)}!=0 && p.flag!=255 && p.flag&128==0 && p.percent<=100 {return Some(p.percent)}
        None
    }
    #[cfg(target_os="android")]
    {
        let handle=app.try_state::<PhonePower>()?;
        let ans=handle.0.run_mobile_plugin::<serde_json::Value>("level", ()).ok()?;
        ans.get("percent").and_then(|v|v.as_u64()).filter(|v|*v<=100).map(|v|v as u8)
    }
    #[cfg(not(any(target_os="android",target_os="windows")))] {let _=app;None}
}
#[tauri::command]
async fn reader_brightness(app: tauri::AppHandle, percent: Option<u8>) -> bool {
    if percent.is_some_and(|p| !(5..=100).contains(&p)) { return false; }
    #[cfg(target_os="android")]
    {
        if let Some(handle)=app.try_state::<PhonePower>() {
            return handle.0.run_mobile_plugin::<serde_json::Value>("brightness", serde_json::json!({"percent":percent})).is_ok();
        }
        false
    }
    #[cfg(not(target_os="android"))] {let _=(app,percent);false}
}
#[cfg(target_os="windows")]
fn set_display_awake(enabled: bool) -> bool {
    #[link(name="kernel32")] extern "system" { fn SetThreadExecutionState(es:u32)->u32; }
    const CONTINUOUS:u32=0x80000000;
    const DISPLAY_REQUIRED:u32=0x00000002;
    unsafe { SetThreadExecutionState(CONTINUOUS | if enabled { DISPLAY_REQUIRED } else { 0 })!=0 }
}
#[tauri::command]
async fn reader_keep_awake(app: tauri::AppHandle, enabled: bool) -> bool {
    #[cfg(target_os="android")]
    {
        if let Some(handle)=app.try_state::<PhonePower>() {
            return handle.0.run_mobile_plugin::<serde_json::Value>("keepAwake", serde_json::json!({"enabled":enabled})).ok()
                .and_then(|v|v.get("active").and_then(|x|x.as_bool())).unwrap_or(false);
        }
        false
    }
    #[cfg(target_os="windows")]
    {
        let handle=app.clone();
        let (send,recv)=std::sync::mpsc::sync_channel(1);
        if app.run_on_main_thread(move || {
            let foreground=handle.get_webview_window("main").is_some_and(|w|w.is_focused().unwrap_or(false)&&w.is_visible().unwrap_or(false));
            let allow=enabled&&foreground;
            let ok=set_display_awake(allow)&&(!enabled||allow);
            let _=send.send(ok);
        }).is_err(){return false}
        tauri::async_runtime::spawn_blocking(move||recv.recv_timeout(std::time::Duration::from_secs(2)).unwrap_or(false)).await.unwrap_or(false)
    }
    #[cfg(not(any(target_os="android",target_os="windows")))] {let _=(app,enabled);false}
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
 let builder=tauri::Builder::default().plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_fs::init());
 #[cfg(target_os="android")]
 let builder=builder.plugin(tauri::plugin::Builder::<tauri::Wry>::new("device-power").setup(|app,api| {
    app.manage(PhonePower(api.register_android_plugin("ru.ktl.mangoreader","PowerPlugin")?)); Ok(())
 }).build());
 #[cfg(target_os="android")]
 let builder=builder.plugin(tauri::plugin::Builder::<tauri::Wry>::new("reader-vault").setup(|app,api| {
    app.manage(vault::ReaderVault(api.register_android_plugin("ru.ktl.mangoreader","VaultPlugin")?)); Ok(())
 }).build());
 #[cfg(target_os="android")]
 let builder=builder.plugin(tauri::plugin::Builder::<tauri::Wry>::new("reader-network").setup(|app,api| {
    app.manage(dav::ReaderNetwork(api.register_android_plugin("ru.ktl.mangoreader","ReaderNetworkPlugin")?)); Ok(())
 }).build());
 #[cfg(target_os="android")]
 let builder=builder.plugin(tauri::plugin::Builder::<tauri::Wry>::new("reader-update").setup(|app,api| {
    app.manage(update::ReaderUpdate(api.register_android_plugin("ru.ktl.mangoreader","ReaderUpdatePlugin")?)); Ok(())
 }).build());
 #[cfg(target_os="windows")]
 let builder=builder.on_window_event(|window,event| {
    if window.label()=="main" && matches!(event,tauri::WindowEvent::Focused(false)|tauri::WindowEvent::Destroyed) {
        let _=window.run_on_main_thread(||{set_display_awake(false);});
    }
 });
 builder.invoke_handler(tauri::generate_handler![battery_percent,reader_brightness,reader_keep_awake,dav::reader_dav,dav::reader_dav_probe,vault::reader_vault_status,vault::reader_vault_save,vault::reader_vault_clear,vault::reader_dav_stored,update::reader_update_check,update::reader_update_download_install,update::reader_update_cancel,update::reader_update_open_install_settings]).run(tauri::generate_context!()).expect("reader runtime");
}
