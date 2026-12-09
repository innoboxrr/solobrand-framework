/**
 * The @solobrand/generator version written into every manifest. Kept equal to
 * package.json by a test (runtime code here cannot read package.json: no
 * node:fs in the build). The release's version step rewrites it (scripts/release/version.mjs,
 * `syncGeneratorVersion`, P24-66): never bump it by hand.
 */
export const GENERATOR_VERSION = '0.1.44';
