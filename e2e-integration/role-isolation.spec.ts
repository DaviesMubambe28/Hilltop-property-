import {expect,test} from '@playwright/test';

test('agent route does not reveal content without authorization',async({page})=>{
  await page.goto('/agent.html');
  await expect(page.locator('#protected-workspace')).toBeHidden();
  await expect(page).toHaveURL(/sign-in\.html/);
});
