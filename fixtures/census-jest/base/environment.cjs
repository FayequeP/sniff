const { TestEnvironment } = require("jest-environment-node");

module.exports = class FixtureEnvironment extends TestEnvironment {
  async setup() {
    await super.setup();
    this.global.fixtureEnvironment = "ready";
  }

  async handleTestEvent(event) {
    if (event.name === "test_start") this.global.fixtureEvent = true;
  }
};
