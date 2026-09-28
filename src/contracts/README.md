# Unified EmailProvider Contract

The normalized contract lives in `src/email/`. It covers EmailAccount, Message, Thread, Sender, Recipients, AttachmentRef, Folder, ReadState, provider IDs, capabilities, bounded pagination and safe provider error categories.

`FakeEmailProvider` is the synthetic contract adapter. It is account-scoped, bounded, trace-safe and send-disabled. Provider adapters remain below the contract. Product features must not branch into separate Gmail, Outlook or Yahoo application paths.
