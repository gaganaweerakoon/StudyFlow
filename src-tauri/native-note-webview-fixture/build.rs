fn main() {
    #[cfg(feature = "mounted-notes-webview")]
    {
        println!("cargo:rerun-if-changed=mounted/tauri.conf.json");
        println!("cargo:rerun-if-changed=mounted/dist");
        assert!(std::path::Path::new("mounted/dist/index.html").is_file()
            && std::path::Path::new("mounted/dist/pdfjs/pdf.worker.min.mjs").is_file(),
            "Build the isolated mounted Notes Vite assets before compiling its native fixture");
    }
    #[cfg(feature = "fixture-webview")]
    tauri_build::build();
}
