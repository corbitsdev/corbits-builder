# Takes the app down. It stops the app and disables it, so it does not start with the server
# again. The data, releases and marker stay, so the next publish starts from them.
# Arguments: the project id.
PROJECT=${1-}
need "$PROJECT" "$PROJECT_SHAPE"

STAGE=unpublish
[ -d "$ROOT" ] || finish ok
hold
case $(holder "$PROJECT") in
  other) finish other_app_present ;;
  none) finish ok ;;
esac
if [ -f "$UNIT_FILE" ]; then systemctl disable --now --quiet "$UNIT"; fi
finish ok
