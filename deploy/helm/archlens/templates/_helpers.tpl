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
{{- if and (kindIs "map" $v) (ne $k "access") -}}
{{- include "archlens.noSecrets" (dict "path" (printf "%s.%s" $path $k) "in" $v) -}}
{{- end -}}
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
{{- if not (hasKey $c "auth") -}}
{{- fail "config.auth: configure o login (docs/login.md), ou escreva auth: false se um proxy já faz o login na frente" -}}
{{- end -}}
{{- if and $c.auth (not .Values.existingSecret) -}}
{{- fail "existingSecret: o login precisa de um Secret que já exista, com as variáveis citadas em config.auth" -}}
{{- end -}}
{{- if and $c.backup (not .Values.backups.enabled) -}}
{{- fail "config.backup: com backups.enabled em false não há volume para as cópias" -}}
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
{{- if and .Values.backups.enabled (not (hasKey $c "backup")) -}}
{{- $_ := set $c "backup" (dict "dir" "/backups" "everyHours" 24 "keep" 14) -}}
{{- end -}}
{{- toPrettyJson $c -}}
{{- end -}}
