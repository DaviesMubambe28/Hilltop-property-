import {expect,test} from '@playwright/test';

test('editor route shows a recoverable access state without credentials',async({page})=>{
  await page.goto('/editor.html');
  await expect(page.locator('#protected-workspace')).toBeHidden();
  await expect(page).toHaveURL(/sign-in\.html/);
});
