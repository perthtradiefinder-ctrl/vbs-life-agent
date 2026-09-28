# Gmail adapter boundary

This adapter is server-side infrastructure under the unified `EmailProvider` contract. It does not create a Gmail-specific client application and it does not implement draft or send operations.

The default scope is `https://www.googleapis.com/auth/gmail.readonly`, which supports bounded read/search. Metadata-only mode accepts `https://www.googleapis.com/auth/gmail.metadata`; in that mode the adapter does not issue body reads or Gmail `q` searches because Google documents those limitations. Message-list pages are capped by the shared contract and each listed message is fetched individually with a metadata format unless body retrieval is explicitly requested.

OAuth authorization-code helpers build server-side authorization URLs and exchange or refresh tokens without logging them. Refresh tokens belong in the existing sealed server credential vault. No client ID, client secret, access token, refresh token or mailbox content belongs in this repository.

Official documentation re-checked for this story on 2026-09-28:

- https://developers.google.com/workspace/gmail/api/auth/scopes
- https://developers.google.com/workspace/gmail/api/auth/web-server
- https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list
- https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get
- https://developers.google.com/workspace/gmail/api/reference/rest/v1/Format
