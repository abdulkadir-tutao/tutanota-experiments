use minicbor::{Decode, Encode};

use crate::error::{CoreError, CoreResult};

/// Encode a value into compact CBOR bytes for low-overhead binary IPC (`tauri::ipc::Response` / Worker transfers).
pub fn encode_cbor<T: Encode<()>>(value: &T) -> CoreResult<Vec<u8>> {
    minicbor::to_vec(value).map_err(|err| CoreError::Serialization(err.to_string()))
}

/// Decode a value from CBOR bytes.
pub fn decode_cbor<'a, T: Decode<'a, ()>>(bytes: &'a [u8]) -> CoreResult<T> {
    minicbor::decode(bytes).map_err(|err| CoreError::Serialization(err.to_string()))
}
