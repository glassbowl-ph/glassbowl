# glassbowl-draw

The `glassbowl-draw/v1` algorithm for Python: pool commitments, the randomness stream derived from a drand beacon, unbiased sampling and full raffle replay. Pure functions with no I/O, apart from the drand client. The work runs in the Rust core (`crates/glassbowl-core`), built in as `glassbowl_draw._engine`, so building from source needs Rust.

## License

Apache License 2.0: see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). The rest of the Glassbowl repository is licensed differently: see its [root `LICENSE`](../../LICENSE).
