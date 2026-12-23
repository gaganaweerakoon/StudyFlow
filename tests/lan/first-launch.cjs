// A new profile with a LAN bridge always starts at the installed welcome screen.
// Exercise the real controls before the synthetic peer becomes available.
module.exports = async function firstLaunch(page) {
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('Pair with your PC').waitFor();
  await button('Continue without pairing').click();
  await button('Skip for now').click();
  await page.locator('#intro').waitFor({ state: 'detached' });
};
