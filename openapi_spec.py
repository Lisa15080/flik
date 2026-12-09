"""Generate route inventory and section schemas from the live service."""

import re
from schema import groups, labels


def spec(app):
    schemas = {}
    for k, g in groups.items():
        fields = {}
        for n, s in g["fields"].items():
            t = s["type"]
            fields[n] = {
                "title": s["label"],
                "type": {"num": "number", "int": "integer"}.get(t, "string"),
            }
            if t.startswith("*"):
                fields[n].update(type="array", items={"type": "string"})
        item = {"type": "object", "properties": fields, "title": g["label"]}
        schemas[k] = {"type": "array", "items": item} if g["add"] else item
    schemas["PropertyWrite"] = {
        "type": "object",
        "required": ["data", "version"],
        "properties": {
            "version": {"type": "integer", "minimum": 0},
            "status": {"type": "integer", "minimum": 0, "maximum": 9},
            "data": {
                "type": "object",
                "properties": {
                    k: {"$ref": "#/components/schemas/" + k} for k in groups
                },
            },
        },
    }
    schemas["Selection"] = {
        "type": "object",
        "properties": {
            "mask": {
                "type": "array",
                "items": {"type": "string", "enum": list(labels)},
            },
            "selection": {"type": "array", "items": {"type": "string"}},
        },
    }
    paths = {}
    for rule in app.url_map.iter_rules():
        if not rule.rule.startswith("/api/"):
            continue
        url = re.sub("<(.*?)>", r"{\1}", rule.rule)
        for m in sorted(rule.methods - {"OPTIONS", "HEAD"}):
            op = {
                "operationId": rule.endpoint.replace(".", "_")
                + "_"
                + m
                + ("_personal" if url == "/api/tasks" else ""),
                "parameters": [
                    {
                        "name": x,
                        "in": "path",
                        "required": True,
                        "schema": {"type": "string"},
                    }
                    for x in rule.arguments
                ],
                "responses": {
                    "200": {"description": "Успешно"},
                    "403": {"description": "Нет доступа"},
                    "409": {"description": "Конфликт версий"},
                },
            }
            if m != "GET":
                op["parameters"].append(
                    {
                        "in": "header",
                        "name": "X-Rich",
                        "required": True,
                        "schema": {"type": "string", "enum": ["1"]},
                    }
                )
                typ = "application/json"
                body = {"type": "object"}
                if m == "PUT" and "/properties/" in url:
                    body = {"$ref": "#/components/schemas/PropertyWrite"}
                if m == "POST" and url.endswith(("/pdf", "/grants")):
                    body = {"$ref": "#/components/schemas/Selection"}
                if m == "POST" and url.endswith(("/avatar", "/files")):
                    typ = "multipart/form-data"
                    body = {
                        "type": "object",
                        "properties": {"file": {"type": "string", "format": "binary"}},
                    }
                op["requestBody"] = {"content": {typ: {"schema": body}}}
            if url.startswith(("/api/auth", "/api/link", "/api/file", "/api/feed/")):
                op["security"] = []
            paths.setdefault(url, {})[m.lower()] = op
    return {
        "openapi": "3.0.3",
        "info": {"title": "Недвижимость", "version": "1.0"},
        "paths": paths,
        "components": {
            "schemas": schemas,
            "securitySchemes": {
                "session": {"type": "apiKey", "in": "cookie", "name": "rich"}
            },
        },
        "security": [{"session": []}],
    }
