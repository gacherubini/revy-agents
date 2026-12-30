// The public keys an engine package may be signed with (Ed25519, the `x` of the key's JWK, base64url). The secret one lives only
// as a GitHub Actions secret of the code repository. An app takes light updates only after a full update brings it these keys.
// Rotating: add the new key beside the old one in a full update, sign with the new one, drop the old one in a later full update.
export const ENGINE_KEYS = ["e4Iws0W75fwgFx7DsyUUxO1XSe5i2UVYzHm3XpGweew"];
