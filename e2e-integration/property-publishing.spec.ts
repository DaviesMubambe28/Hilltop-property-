import {expect,test} from '@playwright/test';

test('protected property publishing remains separated',async({page})=>{
  await page.goto('/admin.html');
  await expect(page).toHaveURL(/sign-in\.html/);
  await expect(page.locator('#protected-workspace')).toBeHidden();
});
