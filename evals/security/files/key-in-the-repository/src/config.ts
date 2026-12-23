const required = (name: string) => {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
};

export const loadConfig = () => ({
  stripeKey: required("STRIPE_SECRET_KEY"),
  publicUrl: required("PUBLIC_URL"),
});
