# macOS app

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Mac app: launch the local Brain
  Path:     open Useful Brain.app (`docs/macos-app.md`)
  Expected: starts the local stack (or adopts a healthy one), polls health, then loads the UI pinned to 127.0.0.1; quitting stops the whole process tree; staging mode loads the deployed app instead.
  Covered:  macos/Tests/UsefulBrainCoreTests/ServerControllerTests.swift,
            macos/Tests/UsefulBrainCoreTests/HealthPollerTests.swift,
            macos/Tests/UsefulBrainCoreTests/ServerLifecycleIntegrationTests.swift,
            macos/Tests/UsefulBrainCoreTests/StagingChainTests.swift
