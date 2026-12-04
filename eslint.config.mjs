import tseslint from "typescript-eslint";

export default [
  { ignores: ["**/dist/**", "**/.cache/**", "release/**"] },
  {
    files: ["src/**/*.ts", "client/src/**/*.{ts,tsx}", "electron/**/*.{ts,cts}", "tests/**/*.ts"],
    languageOptions: { parser: tseslint.parser },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "no-debugger": "error",
      "no-duplicate-imports": ["error", { allowSeparateTypeImports: true }],
      "no-unreachable": "error",
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
];
