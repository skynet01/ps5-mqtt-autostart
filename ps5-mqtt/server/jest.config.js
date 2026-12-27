/** @type {import('ts-jest/dist/types').InitialOptionsTsJest} */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  testRegex: ".*__tests__.*\\.test\\.ts$",
  transform: {
    "^.+\\.ts$": [
      "ts-jest",
      {
        tsconfig: "tsconfig.test.json",
      },
    ],
  },
  // playactor requires got 16, which is ESM only: fine for Node, not for Jest.
  // No unit test makes a request.
  moduleNameMapper: { "^got$": "<rootDir>/src/__mocks__/got.ts" },
  collectCoverage: true,
  coveragePathIgnorePatterns: ["/node_modules/", "/dist/"],
}
