#import <UserNotifications/UserNotifications.h>
#include <node_api.h>

// Electron does not say what the person answered, and macOS tells it only to the app itself, so this
// runs inside the app's own process.
static napi_value allowed(napi_env env, napi_callback_info info) {
  __block BOOL isAllowed = NO;
  dispatch_semaphore_t answered = dispatch_semaphore_create(0);
  [UNUserNotificationCenter.currentNotificationCenter
      getNotificationSettingsWithCompletionHandler:^(
          UNNotificationSettings *settings) {
        isAllowed =
            settings.authorizationStatus == UNAuthorizationStatusAuthorized ||
            settings.authorizationStatus == UNAuthorizationStatusProvisional;
        dispatch_semaphore_signal(answered);
      }];
  dispatch_semaphore_wait(answered,
                          dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC));
  napi_value result;
  napi_get_boolean(env, isAllowed, &result);
  return result;
}

NAPI_MODULE_INIT() {
  napi_value function;
  napi_create_function(env, "allowed", NAPI_AUTO_LENGTH, allowed, NULL,
                       &function);
  napi_set_named_property(env, exports, "allowed", function);
  return exports;
}
