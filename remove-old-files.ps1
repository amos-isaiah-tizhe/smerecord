# Run from the project folder (the one that contains package.json). Safe to run twice.
# Removes the old Python/Docker version of the app and JavaScript files nothing uses any more.
$old = @(
  'DEPLOYMENT.md','CHANGELOG.md','docker-compose.yml',
  'backend\auth.py','backend\config.py','backend\database.py','backend\main.py','backend\models.py','backend\schemas.py',
  'backend\requirements.txt','backend\Dockerfile','backend\server.js',
  'backend\package.json','backend\package-lock.json','backend\nodemon.json','backend\.env.example','backend\.gitignore',
  'backend\README.md','backend\README-SETUP.md',
  'backend\controllers\adminNotificationController.js','backend\controllers\adminUserController.js',
  'backend\controllers\bookController.js','backend\controllers\categoryController.js','backend\controllers\notificationController.js',
  'backend\routes\notifications.js','backend\utils\email.js'
)
foreach ($f in $old) {
  if (Test-Path $f) { Remove-Item $f -Force; Write-Host "removed  $f" } else { Write-Host "(not there) $f" }
}
if (Test-Path 'backend\node_modules') { Remove-Item 'backend\node_modules' -Recurse -Force; Write-Host 'removed  backend\node_modules' }
Write-Host 'Done. Now run: npm test'
