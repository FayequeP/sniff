const { appendFileSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { join } = require("node:path");

function observe(request) {
  if (
    /^(?:chai|should|power-assert|@power-assert\/[^/]+)(?:\/|$)|\/node_modules\/(?:chai|should|power-assert|@power-assert\/[^/]+)(?:\/|$)/.test(
      request.replaceAll("\\", "/"),
    )
  ) {
    const observer = globalThis[Symbol.for("sniff.census.observeUnsupported")];
    if (typeof observer === "function") {
      observer();
      return;
    }
    const file = process.env.SNIFF_CENSUS_ACTIVE_FILE;
    const key = file ? createHash("sha256").update(file).digest("hex") : "all";
    appendFileSync(join(process.env.SNIFF_CENSUS_OUTPUT, `unsupported-${key}`), "unsupported\n");
  }
}

module.exports = {
  sync(request, options) {
    observe(request);
    const result = options.defaultResolver(request, options);
    observe(result);
    return result;
  },
  async async(request, options) {
    observe(request);
    const result = await (options.defaultAsyncResolver || options.defaultResolver)(
      request,
      options,
    );
    observe(result);
    return result;
  },
};
