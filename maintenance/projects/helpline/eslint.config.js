import ts from "typescript-eslint";

export default ts.config(
  {
    extends: ts.configs.recommendedTypeChecked,
    files: ["{src,tests}/**/*.ts"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: ["tests/**/*.ts"],
    rules: {
      "@typescript-eslint/no-floating-promises": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
    },
  },
);
