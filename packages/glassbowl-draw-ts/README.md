# glassbowl-draw (TypeScript)

The `glassbowl-draw/v1` algorithm in TypeScript, for checking draws in the browser: canonical JSON, the pool's Merkle root, commitments, the seed and HMAC stream, unbiased sampling, full raffle replay and drand beacon verification. It ports the Python reference in [`../glassbowl-draw`](../glassbowl-draw) and passes every file in [`vectors/`](../../vectors); the algorithm itself is specified in [`spec/glassbowl-draw-v1.md`](../../spec/glassbowl-draw-v1.md).

No I/O: fetching beacons from drand's relays is left to the caller (`beaconUrl`, then `parseBeacon`).

Libraries: `@noble/hashes` (SHA-256, HMAC), `@noble/curves` (BLS12-381 short signatures, for quicknet) and `canonicalize` (RFC 8785). 64-bit stream values are bigints.

```sh
just check-draw-ts   # lint, type check and the vector tests
```

Parse event logs with `parseJson`, not `JSON.parse`: it keeps `1.0` or `1e2` from passing as integers, which the Python reference rejects. It needs `JSON.parse` source text access (Node 22+, Chrome 114+, Firefox 135+, Safari 18.4+) and throws where that's missing.

## License

Apache License 2.0: see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). The rest of the Glassbowl repository is licensed differently: see its [root `LICENSE`](../../LICENSE).
