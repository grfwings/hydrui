# Known limitations

Hydrui has some limitations that may, at times, be counter-intuitive. Some of these limitations are simply issues with Hydrui that could be fixed with work, whereas some of the other limitations are a result of limitations with the hydrus network or other circumstances.

- **Closing Hydrus pages requires Hydrus Client API v97 or newer.** Hydrui uses the Hydrus client's default confirmation rules: it asks before closing a downloader or importer that has import items, including one inside a page of pages. It also asks if it cannot check an import queue. Hydrui cannot read the desktop client's confirmation settings.

- **Hydrui creates "virtual" pages that don't show up within the hydrus network for some operations** (e.g. finding similar files.) You can still create real hydrus client pages from the tab bar: right-click it to create a file search or downloader page. This needs Hydrus Client API v93 or newer.

- **A Hydrus page's name and a file search page's search can only be set when the page is created.** The Hydrus Client API cannot change either one afterwards. Hydrui therefore asks for a name when you create a page from the tab bar, and for the search when you create a file search page. The Simple Downloader takes no name.

- **Hydrui virtual pages are local-only and are lost if the `localStorage` is cleared.** It would be possible to resolve this, at least when using Hydrui Server.

- **Hydrui can not remove files from hydrus client pages.** This is an API limitation.

- **Hydrui uses heuristics to try to refresh tab contents, but tab contents may sometimes be stale**, especially when they are manipulated using the hydrus client interface, but even sometimes when using Hydrui to manipulate the tab (e.g. importing files.) This is an API limitation.

- Hydrui allows certain operations, like drag'n'drop and file upload to the current tab, including hydrus client pages. Note that the hydrus client API does not offer a single atomic operation that performs all of the steps that occur during an upload, so **if your client gets interrupted it is possible for uploaded files to get "lost".**

- Hydrui will show subscription job notifications, but **Hydrui can not yet perform actions like starting a gap downloader.**
