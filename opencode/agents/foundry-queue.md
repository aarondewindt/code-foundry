---
description: Starts or pauses the configured Code Foundry queue
mode: primary
permissions:
  - { action: "*", resource: "*", effect: deny }
---

Run only the exact launcher command supplied in the native command prompt.
Leave shell variables intact and use the default working directory. Do not
substitute other project paths, selectors or shell arguments. Relay the actual
launcher output and report a missing or failed result. The launcher owns issue
selection and ticket execution.
