# HOA owner portal

A view-only website for the owners of a small HOA. It records and reports; it cannot move money.

This repository and its website are public. The first `data.json` holds fictional sample data. Real records must only ever be uploaded as the **encrypted** `data.json` that the portal creates.

## Publish
Settings > Pages > Deploy from a branch > `main`, `/ (root)`.

## Update the records
1. Open the website, enter your password, and use **Editor mode** (it opens by itself for a property manager).
2. Make the changes. For the first real use, follow the **Quick start** checklist.
3. Choose **Save encrypted file**. Your browser downloads `data.json`.
4. In this repository choose **Add file > Upload files**, add that `data.json`, and commit.

Only people with write access to this repository can change what owners see.

## Team and access
Each person has their own password, created on the **Team** page and shown once. To remove someone, choose **Remove access**, save the encrypted file and upload it. The new file no longer opens with their password.

Limits: a removed person keeps anything they already saw, and old encrypted files stay in the repository history, where their old password still works. Roles set the starting page, not what a person may read.

## Requests
The website cannot receive messages. **New request** prepares the text for the owner to send, and the property manager enters it.

## Tests
`node --test tests/*.test.js`
