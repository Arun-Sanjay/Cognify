# Learning fixtures

`graph.json` is `test/fixtures/graph/valid` compiled by the graph pipeline
(`graphCli.js build --graph <a copy of it>`): 6 skills in 2 strands, 5 edges,
15 items (mcq, expression, numeric, solutions), one lateral route
(`lateral-test`). The learning tests copy it into a temp folder, so a test can
change or delete it to check reloading. Rebuild it the same way if the
compiled format changes (`graphFormatVersion`).
