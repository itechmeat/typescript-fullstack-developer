import ts from "typescript-eslint";

export default ts.config({
  extends: ts.configs.recommendedTypeChecked,
  files: ["packages/*/src/**/*.ts"],
  languageOptions: {
    parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
  },
});
