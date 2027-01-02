{{- define "archlens.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 50 | trimSuffix "-" -}}
{{- else if contains (include "archlens.name" .) .Release.Name -}}
{{- .Release.Name | trunc 50 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name (include "archlens.name" .) | trunc 50 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "archlens.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 50 | trimSuffix "-" -}}
{{- end -}}

{{- define "archlens.selector" -}}
app.kubernetes.io/name: {{ include "archlens.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "archlens.labels" -}}
{{ include "archlens.selector" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end -}}

{{/* A secret written where only the name of its variable goes: said by the field, never by the value. */}}
{{- define "archlens.noSecrets" -}}
{{- $instead := dict "clientsecret" "clientSecretEnv" "sessionkey" "sessionKeyEnv" "apikey" "apiKeyEnv" "gittoken" "gitTokenEnv" "authorization" "headersEnv" "api-key" "headersEnv" "x-api-key" "headersEnv" -}}
{{- $path := .path -}}
{{- range $k, $v := .in -}}
{{- $right := get $instead (lower $k) -}}
{{- if and $right (ne $k $right) (not (hasSuffix "headersEnv" $path)) -}}
{{- fail (printf "%s.%s: segredo não entra nos valores. Use %s, com o nome de uma variável do existingSecret" $path $k $right) -}}
{{- end -}}
{{- if and (or (hasSuffix "Env" $k) (hasSuffix "headersEnv" $path)) (kindIs "string" $v) (not (regexMatch "^[A-Za-z_][A-Za-z0-9_]*$" $v)) -}}
{{- fail (printf "%s.%s: deve ser o nome de uma variável do existingSecret, nunca o valor" $path $k) -}}
{{- end -}}
{{- if and (kindIs "map" $v) (ne $k "access") -}}
{{- include "archlens.noSecrets" (dict "path" (printf "%s.%s" $path $k) "in" $v) -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{/* A database has only names of variables: said by the field, never by the value. */}}
{{- define "archlens.checkDatabases" -}}
{{- $c := .Values.config -}}
{{- $d := .Values.database -}}
{{- range $name, $db := $c.databases -}}
{{- range $k, $v := $db -}}
{{- if not (has $k (list "urlEnv" "adminUrlEnv" "caFile" "tls")) -}}
{{- fail (printf "config.databases.%s.%s: o endereço do banco não entra nos valores. Use urlEnv, com o nome de uma variável do existingSecret" $name $k) -}}
{{- end -}}
{{- end -}}
{{- if and $d.migrate.enabled (not $db.adminUrlEnv) -}}
{{- fail (printf "config.databases.%s.adminUrlEnv: com database.migrate.enabled, diga o nome da variável do database.adminSecret" $name) -}}
{{- end -}}
{{- end -}}
{{- if and $c.databases (not .Values.existingSecret) (not .Values.extraEnv) -}}
{{- fail "existingSecret: config.databases precisa de um Secret que já exista, com a variável citada em urlEnv" -}}
{{- end -}}
{{- if $d.migrate.enabled -}}
{{- if not $c.databases -}}{{- fail "database.migrate.enabled: não há bancos em config.databases" -}}{{- end -}}
{{- if not $d.adminSecret -}}{{- fail "database.adminSecret: o Job de migração precisa de um Secret que já exista, com a variável citada em adminUrlEnv" -}}{{- end -}}
{{- if eq $d.adminSecret .Values.existingSecret -}}{{- fail "database.adminSecret: use um Secret só dele; o existingSecret vai inteiro para o servidor" -}}{{- end -}}
{{- end -}}
{{- end -}}

{{- define "archlens.check" -}}
{{- $c := .Values.config -}}
{{- if not $c.bases -}}
{{- fail "config.bases: diga ao menos uma base, como { id: corporativo, path: /data/corporativo/architecture, create: json }" -}}
{{- end -}}
{{- range $k := list "port" "host" "internal" "log" -}}
{{- if hasKey $c $k -}}{{- fail (printf "config.%s: quem define é o chart; tire dos valores" $k) -}}{{- end -}}
{{- end -}}
{{- include "archlens.noSecrets" (dict "path" "config" "in" $c) -}}
{{- include "archlens.checkDatabases" . -}}
{{- if not (hasKey $c "auth") -}}
{{- fail "config.auth: configure o login (docs/login.md), ou escreva auth: false se um proxy já faz o login na frente" -}}
{{- end -}}
{{- if and $c.auth (not .Values.existingSecret) -}}
{{- fail "existingSecret: o login precisa de um Secret que já exista, com as variáveis citadas em config.auth" -}}
{{- end -}}
{{- if and $c.backup (not .Values.backups.enabled) -}}
{{- fail "config.backup: com backups.enabled em false não há volume para as cópias" -}}
{{- end -}}
{{- if and (kindIs "map" $c.backup) (not (regexMatch "^/(backups|data)(/|$)" ($c.backup.dir | default "/backups"))) -}}
{{- fail "config.backup.dir: precisa ficar em /backups ou em /data, que são os volumes" -}}
{{- end -}}
{{- if and $c.brand (not .Values.configFiles) -}}
{{- fail "config.brand: o logo precisa de configFiles, um ConfigMap que já exista, com o arquivo" -}}
{{- end -}}
{{- if $c.auth -}}
{{- $site := (urlParse (toString $c.auth.publicUrl)).hostname -}}
{{- range $k := list "ingress" "gateway" -}}
{{- $in := get $.Values $k -}}
{{- if and $in.enabled $in.host (ne (lower $in.host) (lower $site)) -}}
{{- fail (printf "%s.host: é \"%s\", e config.auth.publicUrl diz \"%s\". Com login, o archlens só atende o de publicUrl: iguale os dois" $k $in.host $site) -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- if and .Values.ingress.enabled .Values.gateway.enabled -}}
{{- fail "ingress.enabled e gateway.enabled: escolha uma entrada só" -}}
{{- end -}}
{{- if and .Values.ingress.enabled (not .Values.ingress.host) -}}
{{- fail "ingress.host: diga o endereço, o mesmo de config.auth.publicUrl" -}}
{{- end -}}
{{- if .Values.gateway.enabled -}}
{{- if not .Values.gateway.host -}}{{- fail "gateway.host: diga o endereço, o mesmo de config.auth.publicUrl" -}}{{- end -}}
{{- if not .Values.gateway.parentRefs -}}{{- fail "gateway.parentRefs: diga o Gateway que já existe, como [{ name: entrada, namespace: infra }]" -}}{{- end -}}
{{- end -}}
{{- end -}}

{{/* The archlens-gui.json. */}}
{{- define "archlens.config" -}}
{{- $c := deepCopy .Values.config -}}
{{- if and .Values.backups.enabled (or (not (hasKey $c "backup")) (kindIs "map" $c.backup)) -}}
{{- $_ := set $c "backup" (merge ($c.backup | default dict) (dict "dir" "/backups" "everyHours" 24 "keep" 14)) -}}
{{- end -}}
{{- toPrettyJson $c -}}
{{- end -}}

{{/* What the pods of the server and of the migration share: no privilege, and where they may run. */}}
{{- define "archlens.pod" -}}
securityContext:
  runAsNonRoot: true
  runAsUser: 10001
  runAsGroup: 10001
  fsGroup: 10001
  fsGroupChangePolicy: OnRootMismatch
  seccompProfile:
    type: RuntimeDefault
{{- with .Values.image.pullSecrets }}
imagePullSecrets:
  {{- range . }}
  - name: {{ . }}
  {{- end }}
{{- end }}
{{- end -}}

{{- define "archlens.image" -}}
image: "{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}"
imagePullPolicy: {{ .Values.image.pullPolicy }}
securityContext:
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities:
    drop: [ALL]
{{- end -}}

{{- define "archlens.where" -}}
{{- with .Values.nodeSelector }}
nodeSelector: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.tolerations }}
tolerations: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.affinity }}
affinity: {{- toYaml . | nindent 2 }}
{{- end }}
{{- end -}}

{{/* Not the ones of the server: its Service and its Deployment would take the pod of the Job. */}}
{{- define "archlens.migrateLabels" -}}
app.kubernetes.io/name: {{ include "archlens.name" . }}-migrate
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}
