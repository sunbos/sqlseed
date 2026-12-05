# Changelog

**[English](CHANGELOG.md)** | [中文](CHANGELOG.zh-CN.md)

All notable changes to this project will be documented in this file.

Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Select ordered pairs from an existing SQLite parent table with `foreign_key_targets`. Each pair supplies the declared composite foreign key for one appended row across batches and retries.
- The Web workbench can backfill a single full payment per selected order on compatible SQLite files. Review the tenant/order keys and expected amounts before writing, save the configuration and revisit the immutable receipt to reconcile current data after a restart.

### Changed

- Workbench navigation, controls, field editors and dialogs share the neutral component styles in light and dark themes. The candidate Web entry supports `--port 0` for an isolated local instance.

### Fixed

- On Python 3.10 the Web workbench can reconcile and commit a reviewed SQLite payment with the write guard active for the entire transaction.
- Leaving a payment review can cancel its pending approval while the general workbench reads the schema of the same connection.
- Streaming AI progress distinguishes content chunks from completion tokens reported by the backend.
- Regex pattern generation uses the seeded Xeger API shared by rstr 3 and 4. CLI and MCP installations now require a Core version that implements their execution APIs.
- Reject ambiguous CLI table overrides with configuration files and detect stale explicit SQLite column mappings before snapshot replay.
- Keep complex SQLite schema browsing available when a table's generator mapping cannot be inferred.

## [0.2.7] - 2026-11-13

### Changed

- Add a real Chrome workbench smoke check to CI and isolate Windows development dependencies from hosted runner tools.
- Build release packages with Python 3.12, matching the tested CI and public-installation checks instead of automatically selecting the newest Python runtime.
- Standardize bilingual GitHub release notes with offline validation and backup-first synchronization of existing release descriptions.

### Fixed

- Read CLI configuration files once and report unreadable or invalid configurations and snapshots with exit status 2. Report database fill exceptions with exit status 1 and redacted URL credentials; display preview and inspection values literally.
- Preserve literal SQLite filenames when generating configuration templates, and reject configuration output that aliases an existing local source database through a path, symbolic link or hard link.
- Save snapshots without overwriting files when timestamps collide. Replay validates metadata, matches SQLite table names using ASCII case rules, rejects ambiguous table settings and retains `--enrich`.
- Reject cyclic YAML data in configuration files, snapshots and Core MCP requests before clearing or inserting rows, while retaining shared aliases and merge keys.
- Require positive built-in integers for Python generation counts, rejecting booleans and other types before generation or clearing. Validate seeds against the running Python version before a fill can clear existing rows.
- Recognize literal `row[...]` dependencies without mistaking comments or string contents for references, reject unknown explicit `derive_from` sources, and keep database lookup cache keys distinct by scalar type.
- Refresh explicit association values from their declared source on each generation call, preserve sampling settings and caller configuration, respect SQLite table-name aliases, and reject empty or unreadable sources. Filter NULL source values for NOT NULL targets and refresh foreign-key metadata after closing and reopening a connection.
- Honor SQLite NOCASE and RTRIM collations when reserving complete UNIQUE keys and checking existing rows. Do not infer uniqueness for only the ordinary columns of an expression index.
- Preserve Web table and column names such as `__proto__` and `constructor` in drafts, rules and recovery. Keep partial checks usable when a selected upstream association source will be populated during generation.
- Correct Web update-check timeout handling on Windows when clock granularity places the next reading before an exhausted deadline, while preserving another caller's shorter wait budget.
- Preserve hidden states, reduced-motion behavior and native controls in forced-colors mode through explicit CSS precedence; mark the hidden SVG symbol collection as decorative.

### Compatibility

- Core, CLI, AI, Core MCP and Web use the matching 0.2.7 package set. Python remains 3.10+, plugin requirements remain Core `>=0.2.5.dev0,<0.3`, and existing public entry points and configuration fields remain available.
- Invalid counts, cyclic YAML, malformed replay metadata and ambiguous replay table settings now fail explicitly. Enriched replay reads current database contents; it does not restore a saved distribution. Core seed validation preserves values supported by the running Python version.
- Ordinary fills still commit batch by batch, so later failures can leave earlier commits. These checks do not make multi-table generation atomic. Collation-aware generation covers built-in NOCASE/RTRIM on complete SQLite UNIQUE indexes through the production SQLAlchemy adapter; custom collations and partial/expression-index constraints remain database-enforced.

## [0.2.6] - 2026-10-07

### Changed

- Refine Web surface hierarchy, contrast and selection motion, keeping data panels opaque and applying translucent materials to navigation and overlays. Preserve reduced-motion, reduced-transparency and unsupported-filter fallbacks.
- Make workbench guidance more compact, collapse the table directory on narrow screens, enlarge touch targets and keep generation status, blocking reasons and keyboard focus easier to follow. Shorten the English navigation label from Configurations to Configs without changing its page or actions.
- Provide English and Simplified Chinese documentation with localized navigation, refreshed package guidance and macOS setup instructions. Expand native macOS regression coverage across Apple Silicon and Intel.
- Retire obsolete standalone defect probes in favor of the maintained regression suite, and ignore SQLite runtime journal and shared-memory sidecars in the repository.

### Fixed

- Align dependency controls and display generation-locale labels without diagnostic prefixes. Prevent open dropdowns from throwing a `Node.contains` error on window resize.
- Resolve equivalent macOS SQLite path spellings to the same target without folding distinct filenames or opening an extra database descriptor.
- Distinguish Apple unified memory from Intel/shared or dedicated GPU memory. Report unified-memory model capacity as a heuristic budget rather than measured free VRAM or verified backend compatibility.
- Close AI clients, response streams and failed HTTP probes on error paths.
- Install all five local packages together in the quickstart environment, reject unusable virtual environments and print correctly quoted commands for the selected interpreter and shell.
- Distinguish AI rule-cache column sets containing separator characters. Use a versioned, unambiguous column-name hash; legacy hashes are safely invalidated and refreshed on the next suggestion request.
- Adapt terminal progress rendering when the output stream or encoding changes, including UTF-8 capture returning to GBK, and safely display non-ASCII descriptions in narrow terminals without replacing the original generation error.
- Retain ownership of a newly started Web worker if its resume acknowledgement fails, drain it before returning to maintenance, and restore the recovery page after delayed shutdown. Preserve startup diagnostics for service-only recovery without repeating the component installation.

### Compatibility

- Retain the plugin requirement for Core `>=0.2.5.dev0,<0.3`; install matching package versions. Existing Python, CLI and configuration entry points remain unchanged, while AI rule-cache entries with the old column hash are refreshed on demand.
- SQLite cycle appends still require existing non-NULL single-column parent keys and retain the 100,000-key source-pool limit. Ordinary acyclic appends still commit batch by batch; a later failure can leave earlier batches committed. This release does not change those generation or transaction boundaries.

## [0.2.5] - 2026-10-02

### Added

- Add reusable `FillOptions` for single-table generation. Existing `fill()` keyword calls and defaults remain supported; explicit keywords override shared settings.
- Add Simplified Chinese and English interface switching across the Web workbench, configurations, run history and settings, preserving edits and keeping interface language separate from generated-data locale. Bundled message resources also translate supported backend diagnostics.
- Add light, dark and system appearance, browser-local defaults for new configurations, and a shared Web component reference with bundled fonts.
- Support managed component changes on Windows and reviewed updates of optional components with fixed dependencies, wheel hashes and service recovery.
- Add editable AI suggestions and contextual preview-rule editing, keeping unapplied changes separate from active generation rules.
- Support Web preview and atomic append for SQLite cross-table cycles when every internal edge is a single-column foreign key with existing non-NULL parent keys. Freeze the available keys before insertion, recheck sources and rules before writing, and roll back all newly inserted rows in the selected scope if any batch fails.

### Changed

- Split complex AI parsing and graph layout stages into focused helpers, and merge duplicate CSS declarations while preserving rendering and interaction behavior. `fill()` introspection now shows grouped options and typed compatibility keywords; the complete parameter reference remains in the API guide.
- Simplify workbench guidance, configuration actions and relationship views; add pointer-centered graph zoom, stable hover geometry and actionable cycle locations.
- Add editable graph zoom percentages, clearer node and relationship legends, and brief selection feedback for tabs, workflow stages and checkboxes. Respect reduced-motion preferences and keep dependency arrows static rather than implying an active data transfer.
- Guide SQLite clear-and-regenerate failures through a reviewed downstream-table expansion while preserving the selected write mode and final confirmation.
- Deliver Core, CLI, AI, Core MCP and Web together at version 0.2.5. Plugins require Core `>=0.2.5.dev0,<0.3` for shared connection parsing and credential redaction; the 0.2.4 release retains its original dependency metadata.
- Refresh bilingual package and architecture documentation, update the wordmark, and replace obsolete audit logs with concise historical decision records.

### Fixed

- Make both Core MCP tools explicitly use Faker, matching their generated YAML templates and avoiding a fallback to Base when optional Mimesis is absent. The existing target-table-only YAML execution scope is unchanged.
- Close tutorial SQLite connections and explicitly clean up temporary Notebook databases and cache settings, with complete offline execution checks for four affected notebooks.
- Preserve SQLite `mode=memory` connection-pool behavior explicitly across SQLAlchemy 2.0/2.1, avoiding a deprecated implicit default without changing URI parsing or thread policy.
- Reject non-object AI tool arguments through the normal format-error path, apply strict output-limit checks to streaming refinement, and ignore malformed suggestion cache envelopes.
- Bound Web update checks across DNS and response-header waits, retain in-flight request limits after timeouts, and prevent late responses from replacing the active cache result.
- Publish a terminal component-operation failure when temporary-file cleanup fails, preserving installer exit information and service recovery without automatically retrying installation.
- Reject missing or columnless AI refinement targets before reading cached suggestions or calling a model, preserving valid empty tables and SQLite identifier resolution.
- Keep AI-refined suggestions and cached configurations bound to the requested table; retry wrong-target model responses and ignore mismatched caches without silently renaming them.
- Preserve quoted colon identifiers in database sampling, column-value and row-count queries without treating them as SQL parameters or changing sampled JSON/date values.
- Refresh the installer snapshot when reviewing a new component operation plan, so temporary pip/uv detection changes do not permanently block installation; environment and dependency changes are still checked before execution.
- Preserve SQLite file URL identity across encoded and special-character paths; opening an existing file or restoring a session cannot create a missing replacement database.
- Restore each database connection's own unsaved workbench state when switching connections. Distinguish a configuration/database mismatch from a connection failure, offer a route back to the current database or to the matching target, and ignore stale responses after switching.
- Report invalid generator bounds before applying rules; recover empty schemas after a refresh and restore keyboard focus after failed connections or background run polling.
- Keep database credentials out of connection responses, validation errors, exception messages and diagnostic logs without changing runtime connection targets.
- Treat invalid date ranges as configuration errors instead of exhausting random-generation retries; clarify the existing date/time contract in AI prompts and validate malformed JSON containers normally.
- Distinguish malformed AI JSON from empty configurations and feed safe format diagnostics into existing bounded retries; unknown generators follow the existing validation recovery path.
- Constrain strict local AI responses with LM Studio JSON-schema mode or Ollama JSON-object mode. Allow one text-mode compatibility attempt only when the server explicitly rejects the requested format; preserve strict parsing, output-limit checks, authentication failures and unrelated server errors.
- Connect local AI services at `localhost` and loopback IP addresses directly when environment proxies are present, without changing remote proxy routing or HTTPS certificate settings.
- Explain unsupported generation scopes, missing previews and disabled identity-reset controls with their actual cause. Preserve successfully returned samples and keep existing database records separately available for read-only inspection.
- Preserve frontend error feedback and interaction state after failed asynchronous operations; improve light-theme control contrast, selected checkboxes, inspector spacing and diagnostic/example typography.
- Update the PyPI uploader for Core Metadata 2.5 and allow the maintained workflow to publish an existing release tag without changing its source commit.
- Use the shared `pypi` environment for all five existing packages while retaining separate upload jobs and post-publication acceptance; verify publisher permissions using unchanged public release files.
- Upload only the measured Python coverage report, verify the Codecov signer in an isolated keyring, and deploy documentation through the supported GitHub Pages API with artifact provenance checks, bounded polling and cancellation.

### Compatibility

- SQLite cycle appends reuse existing parent records; newly generated cyclic records do not reference one another. Each source pool contains at most 100,000 distinct non-NULL keys. This does not bypass UNIQUE/CHECK constraints or add cross-table backfill. Empty-source cycles, cycles involving composite/overlapping foreign keys or configured associations, PostgreSQL cycles, and clearing cyclic tables before regeneration remain unsupported in the Web workbench.
- Selecting every table or resetting IDs cannot remove an unsupported cycle. Ordinary acyclic appends process tables sequentially and commit each batch, so a later failure can leave earlier batches committed. Atomic rollback applies to the supported SQLite cycle-append and clear-and-regenerate paths. See the [Web workbench guide](docs/web-workbench.md) for the full boundaries.

## [0.2.4] - 2026-09-13

### Added

- Ship the Web workbench as `sqlseed-web`, with schema graphs, column rules, previews, multi-table generation, saved configurations and run history. AI remains optional.
- Add CHECK-aware generator adaptation, foreign-key coverage strategies and coordinated self-reference generation. PostgreSQL uses the SQLAlchemy adapter and psycopg driver.
- Add contract-driven AI validation and repair with bounded model calls, deterministic fallbacks and separate AI MCP tools.
- Add automatic post-upload PyPI acceptance for fresh full wheel, minimal Core/Web and full sdist installations, including source hashes and real SQLite entry-point checks.

### Changed

- Deliver offline Core, CLI, AI, Core MCP and Web as five packages at version 0.2.4. Install `sqlseed-cli` for the `sqlseed` command; the Core package provides the Python API. See the [migration guide](docs/migration.md) for changes from 0.2.3.
- Keep sibling dependencies in the compatible `>=0.2.4.dev0,<0.3` series. Use matching released versions or a single development artifact set.
- Core MCP exposes two offline tools. Launch `mcp-server-sqlseed-ai` separately for the four AI tools; installing the AI package does not add tools to the Core MCP process.
- Refresh English and Chinese READMEs, user and API guides, package metadata and documentation links. Include the complete AGPL-3.0-or-later license text in all five distributions.
- Deploy GitHub Pages after all main CI jobs succeed; publish Python packages through a separate version-tagged release workflow.

### Fixed

- Preserve JSON document values through typed database inserts and accept valid ISO temporal values without double encoding JSON or rejecting compatible SQLite date configurations.
- Identify self-referencing rows by their complete primary key and check complete ordinary UNIQUE keys when assigning parent references; partial and expression indexes remain enforced by the database.
- Preserve explicit generation constraints, handle existing UNIQUE values during appends and enforce CHECK ranges without silently replacing conflicting user rules.
- Close SQLite resources and clean up Web workers on failures, including Windows path and macOS process-cleanup cases.
- Keep AI MCP progress output out of the stdio JSON-RPC stream and enforce AI healing time budgets.

### Compatibility

- Migrate old `sqlseed.cli` imports and MCP client tool selections before upgrading. Core 0.2.3 cannot be combined with the new plugins.
- Ordinary batched fills can retain earlier committed batches after a later failure; inspect the returned count and errors. PostgreSQL composite and cross-schema foreign-key generation still has limitations described in the migration guide.

## [v0.1.20]

### Changed

- Extracted shared `_col()` test helper from `test_mapper.py` and `test_mapper_camelcase.py` into `conftest.make_column_info()`, eliminating 23-line code duplication (CodeFlow R0801, CodeDuplication; SonarCloud Code Smell)

### Fixed

- Merged duplicate test functions `test_non_sensitive_order_no_still_integer` and `test_snake_case_still_works` in `test_mapper_camelcase.py` via `pytest.mark.parametrize` (SonarCloud Major)

## [v0.1.19]

### Added

- Column mapper `_to_snake_case()` normalization: camelCase/PascalCase/Hungarian column names (`sOrderNo`, `sItemNo`, `userName`, `isActive`) now auto-resolve via snake-case fallback after direct matching
- Sensitive identifier pattern rule: `user_no`, `card_no`, `card_number`, `identity_no` (and Hungarian variants `sUserNo`, `sCardNo`) map to masked string output instead of `foreign_key_or_integer`, preventing real values from leaking through FK resolution
- `tests/test_mapper_camelcase.py` — 23 test cases covering camelCase mapping, sensitive field desensitization, and `_to_snake_case()` helper

### Changed

- `pyproject.toml`: moved `sqlite-utils` from required to optional dependency (matches `HAS_SQLITE_UTILS` fallback logic)
- `pyproject.toml`: renamed `notebook` optional dep group to `tqdm` for clarity
- `pyproject.toml`: restored `plugins/` to sdist exclude; added sdist exclude configs to plugin `pyproject.toml` files

### Fixed

- `test_fill_with_snapshot` now sets `SQLSEED_CACHE_DIR` to `tmp_path` via `monkeypatch.setenv`, fixing `PermissionError` when default cache directory is not writable

## [v0.1.17]

### Added

- `RichProgressBackend` now accepts `ascii_only` parameter: when `True`, uses `"line"` spinner (`|/-\`) and omits `BarColumn`, avoiding `UnicodeEncodeError` on GBK/Big5/CP936 console encodings
- `_can_render_unicode()` cached helper probes whether stdout can encode Rich's Braille/block-element characters (U+280B, U+2588, U+2591)
- `create_progress()` auto-falls back to `ascii_only=True` when `_can_render_unicode()` returns `False`, with a debug log message
- `DataOrchestrator` adds SQL operation methods: `execute(sql, params)`, `query(sql, params)`, `fetch_one(sql, params)`, `fetch_all(sql, params)` for direct database interaction
- `BaseSQLiteAdapter._execute(sql, params)` method for parameterized SQL execution
- `DatabaseAdapter` protocol updated with `_execute` method signature

### Changed

- `RichProgressBackend` refresh rate set to 1 Hz (was default 10 Hz) to reduce terminal flicker
- Test suite: `TestRichProgressBackend` and `TestRichProgressBackendAsciiOnly` merged via `pytest.mark.parametrize` to eliminate code duplication

### Fixed

- Windows compatibility: GBK/GB2312/Big5/CP936 encoded terminals no longer crash with `UnicodeEncodeError` when displaying Rich progress bars
- `.gitignore`: removed `*汇总.md` pattern (no longer needed)

## [v0.1.16]

### Added

- `_utils/paths.py` — `get_cache_dir(subdir)` platform-specific cache directory utility (macOS `~/Library/Caches/sqlseed/`, Linux `~/.cache/sqlseed/`, Windows `%LOCALAPPDATA%/sqlseed/`), respects `SQLSEED_CACHE_DIR` env var
- `_utils/progress.py` refactored to Strategy Pattern with multi-backend architecture: `RichProgressBackend` (terminal), `TqdmNotebookBackend` (Jupyter), `NullProgressBackend` (disabled), with automatic environment detection
- `generators/_protocol.py` adds `GenerationError` (retriable runtime error) and `ConfigurationError` (non-retriable config error) exception classes
- `ColumnConfig` adds `normalize_dict_input` model_validator: supports `type` as `generator` alias, auto-routes unknown keys to `params`, flattens nested `params`
- `DataStream` now logs UNIQUE constraint exhaustion warnings with column and generator details
- `DataStream` RuntimeError message includes non-skip column names for faster debugging
- Jupyter notebook tutorial series (`examples/notebooks/`): quickstart, column mapping, generators, DB association, expression/DAGs, AI configuration, MCP server, testing patterns, utilities, CLI reference

### Changed

- `SnapshotManager` default directory changed from `./snapshots` to platform cache dir (`get_cache_dir("snapshots")`)
- `AiConfigRefiner` default cache directory changed from `.sqlseed_cache/ai_configs/` to platform cache dir (`get_cache_dir("ai_configs")`)
- `cli/main.py` `inspect --show-mapping` now uses `orch._resolve_specs()` for accurate column mapping display (previously used `orch.map_column(col)` which skipped FK resolution)
- `cli/main.py` `fill` now outputs warnings for `result.errors` to stderr
- `orchestrator._resolve_user_configs` supports `derive_from`/`expression` in dict-style column configs
- Demo database (`examples/build_demo_db.py`) rewritten as idempotent schema initializer (`ensure_db()`), no longer embeds seed data
- **⚠️ Breaking**: `register_shared_pool` now only registers PK and FK columns to SharedPool (previously registered all non-PK-skip columns). Implicit cross-table association for same-name non-PK/FK columns now requires explicit `ColumnAssociation` config
- UNIQUE columns are no longer overridden by SharedPool implicit association or template pool, preventing duplicate values that caused `IntegrityError`

### Fixed

- `orchestrator.fill_table` now catches `sqlite3.IntegrityError` alongside `OperationalError`, preventing unhandled crashes on UNIQUE/FK violations
- `UniqueAdjuster` uses `params.get("max_length", max_length)` to prevent `KeyError` when `max_length` is absent from params
- `DataStream._attempt_node_generation` catches generator exceptions gracefully instead of propagating to caller
- Backtrack/no-values log level reduced from `warning` to `debug` to reduce noise

## [v0.1.15]

### Fixed
- CI: remove unnecessary try/except in `ExpressionEngine.evaluate` to resolve SonarCloud S2737 and CodeFlow try-except-raise warnings
- CI: add comment documenting intentional `list()` usage in `PluginMediator.apply_template_pool` (SonarCloud S7504)

## [v0.1.14]

### Fixed
- CI: resolve ruff SIM114/SIM102 lint errors in `test_doc_sync.py`
- CI: eliminate all regex from `test_doc_sync.py` to fix SonarCloud S5852 security hotspots
- CI: reduce cognitive complexity of `_extract_number_before_keyword` helper

### Added
- Doc Sync Rules mapping table in CLAUDE.md
- Documentation sync validation tests (`tests/test_doc_sync.py`)

## [v0.1.13]

### Added

#### Core Engine
- Cross-table association support: `ColumnAssociation` config model for explicit source table/column mapping
- Implicit association: `SharedPool` auto-matches cross-table FK references by shared column names
- `EnrichmentEngine` data distribution inference — detects enum columns and value ranges from existing data
- `UniqueAdjuster` auto-tunes unique column parameters to satisfy UNIQUE constraints
- `database/_compat.py` adds `HAS_SQLITE_UTILS` flag for runtime sqlite-utils detection

#### Generators
- 7 new generator types: `username`, `city`, `country`, `state`, `zip_code`, `job_title`, `country_code`
- `ColumnMapper` exact match rules expanded from 68 to 74

#### AI Plugin (sqlseed-ai)
- Auto model selection: `_model_selector` picks the best Gemma 4 model by priority (26B MoE → 31B Dense → 4B → 2B), with multi-backend support (Google AI Studio, LM Studio, Ollama)
- Structured output: `response_format: json_object` forces LLM to return JSON
- Few-shot example library: 4 typical scenarios (users, projects, orders, employees)
- `AiConfigRefiner` self-correction loop: auto-detects and fixes invalid configs, up to 3 retries
- File caching: `.sqlseed_cache/ai_configs/` with schema hash validation, `--no-cache` to skip
- Pre-computed template pool: `sqlseed_pre_generate_templates` hook pre-generates candidate values for complex columns
- Error summary system: `errors.py` smart error classification
- Environment variables: `SQLSEED_AI_API_KEY`, `SQLSEED_AI_BASE_URL`, `SQLSEED_AI_MODEL`, `SQLSEED_AI_TIMEOUT`

#### MCP Server (mcp-server-sqlseed)
- `sqlseed_execute_fill` adds `enrich` parameter for data distribution inference
- `sqlseed_inspect_schema` returns `schema_hash` field

#### CLI
- `fill` command adds `--enrich` flag
- `fill` command adds `--no-ai` flag to skip AI suggestions and template generation
- `ai-suggest` command adds `--verify/--no-verify` and `--timeout` parameters
- `fill` command makes `db_path` optional when using `--config`

#### Tests & Examples
- Add `test_cli_yaml_priority.py` covering CLI YAML priority scenarios
- Add `examples/ai_generation_demo.py` usage example

### Changed

- Simplify `ExpressionEngine` regex patterns
- Optimize code structure and type annotations, remove unnecessary lazy imports
- CI workflows expanded: ruff check covers `plugins/` directory, add concurrency control
- Update dependency version constraints
- Rewrite all project documentation: CLAUDE.md, README.md, GEMINI.md, AGENTS.md, architecture.md
- Rewrite `plugins/sqlseed-ai/README.md` and `plugins/mcp-server-sqlseed/README.md`

### Fixed

- ruff lint cleanup, allow Chinese fullwidth characters (`：`, `（`, `）`)
- Remove unnecessary `sqlite3.OperationalError` catch
- `ProviderRegistry.register_from_entry_points()` fixes non-provider entry point detection

### Removed

- Remove `docs/superpowers/` directory (outdated design specs)
- Remove `suggest.py` and `nl_config.py`, replaced by `SchemaAnalyzer` + `AiConfigRefiner`

## [v0.1.12]

### Added

#### Core Engine
- Core orchestrator `DataOrchestrator` with streaming batch generation
- `ColumnMapper` 9-level strategy chain (exact match → pattern match → type fallback → default)
- `DatabaseAdapter` Protocol with `SQLiteUtilsAdapter` and `RawSQLiteAdapter`
- `PragmaOptimizer` 3-tier optimization (LIGHT / MODERATE / AGGRESSIVE)
- `DataProvider` Protocol with `BaseProvider`, `FakerProvider`, `MimesisProvider`
- `DataStream` memory-efficient streaming data generator
- `RelationResolver` foreign key dependency topological sort
- Plugin system based on `pluggy` with 11 hook points
- CLI commands: `fill`, `preview`, `inspect`, `init`, `replay`, `ai-suggest`
- Python API: `sqlseed.fill()`, `sqlseed.connect()`, `sqlseed.fill_from_config()`, `sqlseed.preview()`
- YAML/JSON config file support
- Config snapshot save and replay
- SQL injection protection (`quote_identifier()` utility)

#### v2.0 — Column DAG & Expression Engine
- `ColumnDAG` column dependency resolution via topological sort
- `ExpressionEngine` safe expression evaluation via `simpleeval` with thread-based timeout protection
- `ConstraintSolver` unique constraint solving with retry and backtracking
- `TransformLoader` dynamic Python script loading (`importlib`)
- `SharedPool` cross-table value sharing for referential integrity
- `IndexInfo` dataclass and `get_index_info()` added to `DatabaseAdapter` Protocol
- `get_sample_rows()` method added to `DatabaseAdapter` Protocol for context sniffing
- `sqlseed_ai_analyze_table` hook (firstresult) for AI-driven schema analysis
- `sqlseed_shared_pool_loaded` hook for cross-table association tracking

#### AI Plugin (sqlseed-ai)
- `SchemaAnalyzer` LLM integration (OpenAI-compatible API)
- Context sniffing: extracts columns, indexes, sample data, foreign keys for LLM analysis
- `AIConfig` configurable model, API key, and base URL
- CLI `ai-suggest` command for AI-driven YAML generation

#### MCP Server (mcp-server-sqlseed)
- `sqlseed_inspect_schema` tool — inspect database schema
- `sqlseed_generate_yaml` tool — AI-driven YAML config generation
- `sqlseed_execute_fill` tool — execute data generation
- FastMCP-based server

### Fixed
- Hook `firstresult` semantics aligned with design docs
- `validate_table_name` adds regex validation
- Expression engine adds timeout protection (default 5 seconds)
- `fill_from_config` correctly passes transform attribute
