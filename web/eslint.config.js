import hooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(...tseslint.configs.recommended, hooks.configs.flat["recommended-latest"], {
  rules: { "@typescript-eslint/no-explicit-any": "error", "react-hooks/set-state-in-effect": "off", "react-hooks/refs": "off" },
}, {
  // Playwright fixtures call a function named use, which isn’t a React hook.
  files: ["e2e/**"], rules: { "react-hooks/rules-of-hooks": "off" },
});
