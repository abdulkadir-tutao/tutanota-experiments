use std::fs;
use std::path::Path;

use rand::RngCore;

/// Load the local SQLCipher encryption key from `data_dir/.sqlcipher.key`,
/// or generate a new 256-bit key with restricted permissions on first launch.
pub fn load_or_create_db_key(data_dir: &Path) -> Result<String, String> {
    fs::create_dir_all(data_dir)
        .map_err(|err| format!("failed to create app data directory: {err}"))?;

    let key_path = data_dir.join(".sqlcipher.key");
    if key_path.exists() {
        let existing = fs::read_to_string(&key_path)
            .map_err(|err| format!("failed to read SQLCipher key: {err}"))?;
        let trimmed = existing.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_owned());
        }
    }

    let mut raw = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut raw);
    let mut hex_key = String::with_capacity(64);
    for byte in raw {
        use std::fmt::Write as _;
        let _ = write!(&mut hex_key, "{byte:02x}");
    }

    fs::write(&key_path, format!("{hex_key}\n"))
        .map_err(|err| format!("failed to persist SQLCipher key: {err}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o600);
        fs::set_permissions(&key_path, perms)
            .map_err(|err| format!("failed to restrict SQLCipher key permissions: {err}"))?;
    }

    Ok(hex_key)
}
