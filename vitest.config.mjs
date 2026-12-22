// Many tests simulate the full night two or three times, which takes over 5 s (the default limit) on a busy computer.
export default { test: { testTimeout: 30000 } };
