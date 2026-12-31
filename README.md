# HOA owner portal

A view-only website for the owners of a small HOA. It records and reports; it cannot move money.

This repository and its website are public. The first `data.json` holds fictional sample data. Real records must only ever be uploaded as the **encrypted** `data.json` that the portal creates.

## Publish
Settings > Pages > Deploy from a branch > `main`, `/ (root)`.

## Update the records
1. Open the website, enter the password, and choose **Property manager** (or **Editor mode** at the bottom).
2. Make the changes. For the first real use, choose **Clear all records**, then **Portal settings**.
3. Choose **Save encrypted file**. Your browser downloads `data.json`.
4. In this repository choose **Add file > Upload files**, add that `data.json`, and commit.

Only people with write access to this repository can change what owners see.

## Roles
The welcome screen (homeowner, board member, property manager) only sets the starting page and menu. It is not a permission: everyone with the password can read every record.

## Passwords
Share the password privately, never in this repository. Old encrypted files stay in the repository history, so an old password still opens old records. Changing the password protects new files only.

## Tests
`node --test tests/*.test.js`
