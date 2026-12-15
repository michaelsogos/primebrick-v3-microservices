# libs/ — the prod vendoring seam

In the clone-source this directory carries only this file so the Dockerfile
`COPY libs ./libs` never fails. In production builds a deploy step vendors
the product library source trees here:

  libs/sdk/src/primebrick_sdk/  (from primebrick-v3-sdk-py)
  libs/dal/src/primebrick_dal/  (from primebrick-v3-dal-py)
  libs/core/src/primebrick_core/ (from primebrick-v3-core-py)

In dev these paths are bind-mounted live from the workspace checkouts —
the image content is overridden and never authoritative.
